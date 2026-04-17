const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const DB_PATH = path.join(__dirname, 'school_clubs.db');

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname));

let db;

// Initialize database
async function initDB() {
    const SQL = await initSqlJs();

    // Load existing database or create new one
    if (fs.existsSync(DB_PATH)) {
        const fileBuffer = fs.readFileSync(DB_PATH);
        db = new SQL.Database(fileBuffer);
    } else {
        db = new SQL.Database();
    }

    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            password TEXT NOT NULL,
            student_id TEXT UNIQUE NOT NULL,
            role TEXT NOT NULL DEFAULT 'Student' CHECK(role IN ('Student','Club Administrator','Admin')),
            grade TEXT NOT NULL DEFAULT 'Freshman' CHECK(grade IN ('Freshman','Sophomore','Junior','Senior'))
        )
    `);

    // Migration: add grade column to existing users table if it doesn't exist
    try {
        db.run(`ALTER TABLE users ADD COLUMN grade TEXT NOT NULL DEFAULT 'Freshman' CHECK(grade IN ('Freshman','Sophomore','Junior','Senior'))`);
        db.run(`UPDATE users SET grade = 'Freshman' WHERE grade IS NULL`);
    } catch (e) {
        // Column already exists, ignore
    }

    db.run(`
        CREATE TABLE IF NOT EXISTS clubs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            category TEXT NOT NULL,
            administrator TEXT NOT NULL,
            day TEXT NOT NULL,
            max_spaces INTEGER NOT NULL DEFAULT 20,
            used_spaces INTEGER NOT NULL DEFAULT 0,
            min_grade TEXT DEFAULT NULL,
            created_by INTEGER DEFAULT NULL
        )
    `);

    // Migration: add min_grade column to existing clubs table if it doesn't exist
    try {
        db.run(`ALTER TABLE clubs ADD COLUMN min_grade TEXT DEFAULT NULL`);
    } catch (e) {
        // Column already exists, ignore
    }

    // Migration: add created_by column to existing clubs table if it doesn't exist
    try {
        db.run(`ALTER TABLE clubs ADD COLUMN created_by INTEGER DEFAULT NULL`);
    } catch (e) {
        // Column already exists, ignore
    }

    // Migration: add detailed_description column to existing clubs table if it doesn't exist
    try {
        db.run(`ALTER TABLE clubs ADD COLUMN detailed_description TEXT DEFAULT NULL`);
    } catch (e) {
        // Column already exists, ignore
    }

    db.run(`
        CREATE TABLE IF NOT EXISTS club_applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            full_name TEXT NOT NULL,
            student_id TEXT NOT NULL,
            email TEXT NOT NULL,
            grade TEXT NOT NULL,
            club_name TEXT NOT NULL,
            reason TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Declined')),
            applied_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS club_members (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            club_name TEXT NOT NULL,
            joined_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id),
            UNIQUE(user_id, club_name)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS club_images (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            club_id INTEGER NOT NULL,
            image_data TEXT NOT NULL,
            filename TEXT NOT NULL,
            uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (club_id) REFERENCES clubs(id)
        )
    `);

    // Seed clubs if table is empty
    const clubCount = db.exec("SELECT COUNT(*) FROM clubs");
    if (clubCount.length === 0 || clubCount[0].values[0][0] === 0) {
        const seedClubs = [
            ['Robotics Club', 'Build and program robots to compete in regional championships. Beginners welcome!', 'Technology', 'Mr. Johnson', 'Monday', 20, 5],
            ['Debate Team', 'Sharpen your public speaking and critical thinking skills through competitive debate.', 'Academic', 'Ms. Williams', 'Tuesday', 15, 8],
            ['Photography', 'Learn composition, lighting, and editing. We cover school events and host exhibitions.', 'Arts', 'Mr. Davis', 'Wednesday', 18, 12],
            ['Green Earth', 'Dedicated to environmental sustainability projects around the campus and community.', 'Community Service', 'Ms. Martinez', 'Thursday', 25, 3],
            ['Chess Club', 'Develop strategic thinking and compete in inter-school chess tournaments.', 'Academic', 'Mr. Johnson', 'Wednesday', 16, 10],
            ['Drama Club', 'Explore acting, directing, and stagecraft. We produce two shows per year.', 'Arts', 'Ms. Thompson', 'Friday', 22, 18],
            ['Music Band', 'Practice and perform as part of the school concert band. All instruments welcome.', 'Arts', 'Mr. Davis', 'Monday', 30, 25],
            ['Basketball Team', 'Competitive basketball training and inter-school matches.', 'Sports', 'Coach Anderson', 'Tuesday', 15, 15],
            ['Science Olympiad', 'Prepare for regional and national science competitions across multiple disciplines.', 'Academic', 'Ms. Williams', 'Thursday', 20, 7],
            ['Volunteer Corps', 'Organize community volunteering events like food drives and charity fundraisers.', 'Community Service', 'Ms. Martinez', 'Friday', 30, 10],
            ['Soccer Team', 'Train and compete in school league soccer tournaments.', 'Sports', 'Coach Anderson', 'Monday', 22, 20],
            ['Coding Club', 'Learn web development, app building, and participate in hackathons.', 'Technology', 'Mr. Johnson', 'Friday', 20, 4]
        ];
        seedClubs.forEach(c => {
            db.run(
                "INSERT INTO clubs (name, description, category, administrator, day, max_spaces, used_spaces) VALUES (?, ?, ?, ?, ?, ?, ?)",
                c
            );
        });
    }

    saveDB();
    console.log('Database initialized successfully.');
}

// Save database to file
function saveDB() {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
}

// ── GET CLUBS (with filters) ──
app.get('/api/clubs', (req, res) => {
    const { category, administrator, day, has_free_spaces, search } = req.query;

    try {
        let query = "SELECT id, name, description, category, administrator, day, max_spaces, used_spaces, min_grade, created_by FROM clubs WHERE 1=1";
        const params = [];

        if (category && category !== 'All') {
            query += " AND category = ?";
            params.push(category);
        }
        if (administrator && administrator !== 'All') {
            query += " AND administrator = ?";
            params.push(administrator);
        }
        if (day && day !== 'All') {
            query += " AND day = ?";
            params.push(day);
        }
        if (has_free_spaces === 'true') {
            query += " AND used_spaces < max_spaces";
        } else if (has_free_spaces === 'full') {
            query += " AND used_spaces >= max_spaces";
        }
        if (search) {
            query += " AND (name LIKE ? OR description LIKE ?)";
            params.push(`%${search}%`, `%${search}%`);
        }

        query += " ORDER BY name ASC";

        // sql.js requires using db.exec for parameterized queries
        const stmt = db.prepare(query);
        stmt.bind(params);
        const clubs = [];
        while (stmt.step()) {
            const row = stmt.getAsObject();
            clubs.push(row);
        }
        stmt.free();

        res.json(clubs);
    } catch (err) {
        console.error('Get clubs error:', err);
        res.status(500).json({ error: 'Failed to fetch clubs.' });
    }
});

// ── CREATE CLUB ──
app.post('/api/clubs', (req, res) => {
    const { name, description, category, administrator, day, max_spaces, created_by } = req.body;

    if (!name || !description || !category || !administrator || !day || !max_spaces) {
        return res.status(400).json({ error: 'All fields are required.' });
    }

    const validCategories = ['Academic', 'Sports', 'Arts', 'Technology', 'Community Service'];
    if (!validCategories.includes(category)) {
        return res.status(400).json({ error: 'Invalid category.' });
    }

    const validDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    if (!validDays.includes(day)) {
        return res.status(400).json({ error: 'Invalid day.' });
    }

    try {
        // Check for duplicate club name
        const existing = db.exec("SELECT id FROM clubs WHERE name = ?", [name]);
        if (existing.length > 0 && existing[0].values.length > 0) {
            return res.status(409).json({ error: 'A club with this name already exists.' });
        }

        db.run(
            "INSERT INTO clubs (name, description, category, administrator, day, max_spaces, used_spaces, min_grade, created_by) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
            [name, description, category, administrator, day, parseInt(max_spaces, 10), req.body.min_grade || null, created_by || null]
        );
        saveDB();

        res.status(201).json({ message: 'Club created successfully!' });
    } catch (err) {
        console.error('Create club error:', err);
        res.status(500).json({ error: 'Failed to create club.' });
    }
});

// ── UPDATE CLUB ──
app.put('/api/clubs/:id', (req, res) => {
    const clubId = parseInt(req.params.id);
    const { name, description, category, administrator, day, max_spaces, user_id, user_role } = req.body;

    if (!name || !description || !category || !administrator || !day || !max_spaces) {
        return res.status(400).json({ error: 'All fields are required.' });
    }

    const validCategories = ['Academic', 'Sports', 'Arts', 'Technology', 'Community Service'];
    if (!validCategories.includes(category)) {
        return res.status(400).json({ error: 'Invalid category.' });
    }

    const validDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    if (!validDays.includes(day)) {
        return res.status(400).json({ error: 'Invalid day.' });
    }

    try {
        const existing = db.exec("SELECT id, created_by FROM clubs WHERE id = ?", [clubId]);
        if (existing.length === 0 || existing[0].values.length === 0) {
            return res.status(404).json({ error: 'Club not found.' });
        }

        // Club Administrator can only edit their own clubs
        if (user_role === 'Club Administrator') {
            const createdBy = existing[0].values[0][1];
            if (createdBy !== user_id) {
                return res.status(403).json({ error: 'You can only edit clubs you created.' });
            }
        }

        // Check for duplicate name (excluding current club)
        const duplicate = db.exec("SELECT id FROM clubs WHERE name = ? AND id != ?", [name, clubId]);
        if (duplicate.length > 0 && duplicate[0].values.length > 0) {
            return res.status(409).json({ error: 'Another club with this name already exists.' });
        }

        db.run(
            "UPDATE clubs SET name = ?, description = ?, category = ?, administrator = ?, day = ?, max_spaces = ?, min_grade = ? WHERE id = ?",
            [name, description, category, administrator, day, parseInt(max_spaces, 10), req.body.min_grade || null, clubId]
        );
        saveDB();

        res.json({ message: 'Club updated successfully!' });
    } catch (err) {
        console.error('Update club error:', err);
        res.status(500).json({ error: 'Failed to update club.' });
    }
});

// ── DELETE CLUB ──
app.delete('/api/clubs/:id', (req, res) => {
    const clubId = parseInt(req.params.id);
    const user_id = parseInt(req.query.user_id);
    const user_role = req.query.user_role;

    try {
        const existing = db.exec("SELECT id, created_by FROM clubs WHERE id = ?", [clubId]);
        if (existing.length === 0 || existing[0].values.length === 0) {
            return res.status(404).json({ error: 'Club not found.' });
        }

        // Club Administrator can only delete their own clubs
        if (user_role === 'Club Administrator') {
            const createdBy = existing[0].values[0][1];
            if (createdBy !== user_id) {
                return res.status(403).json({ error: 'You can only delete clubs you created.' });
            }
        }

        // Delete related applications and memberships first
        const clubNameResult = db.exec("SELECT name FROM clubs WHERE id = ?", [clubId]);
        if (clubNameResult.length > 0 && clubNameResult[0].values.length > 0) {
            const clubName = clubNameResult[0].values[0][0];
            db.run("DELETE FROM club_applications WHERE club_name = ?", [clubName]);
            db.run("DELETE FROM club_members WHERE club_name = ?", [clubName]);
        }

        db.run("DELETE FROM clubs WHERE id = ?", [clubId]);
        saveDB();

        res.json({ message: 'Club deleted successfully!' });
    } catch (err) {
        console.error('Delete club error:', err);
        res.status(500).json({ error: 'Failed to delete club.' });
    }
});

// ── SIGNUP ──
app.post('/api/signup', (req, res) => {
    const { email, full_name, password, student_id, grade } = req.body;

    // Validation
    if (!email || !full_name || !password || !student_id || !grade) {
        return res.status(400).json({ error: 'All fields are required.' });
    }

    const validGrades = ['Freshman', 'Sophomore', 'Junior', 'Senior'];
    if (!validGrades.includes(grade)) {
        return res.status(400).json({ error: 'Invalid grade.' });
    }

    try {
        // Check for duplicate email
        const existingEmail = db.exec("SELECT id FROM users WHERE email = ?", [email]);
        if (existingEmail.length > 0 && existingEmail[0].values.length > 0) {
            return res.status(409).json({ error: 'An account with this email already exists.' });
        }

        // Check for duplicate student ID
        const existingId = db.exec("SELECT id FROM users WHERE student_id = ?", [student_id]);
        if (existingId.length > 0 && existingId[0].values.length > 0) {
            return res.status(409).json({ error: 'An account with this Student ID already exists.' });
        }

        // Insert new user — role defaults to 'Student'
        db.run(
            "INSERT INTO users (email, full_name, password, student_id, role, grade) VALUES (?, ?, ?, ?, 'Student', ?)",
            [email, full_name, password, student_id, grade]
        );
        saveDB();

        res.status(201).json({
            message: 'Account created successfully!',
            user: { email, full_name, student_id, role: 'Student', grade }
        });
    } catch (err) {
        console.error('Signup error:', err);
        res.status(500).json({ error: 'An unexpected error occurred.' });
    }
});

// ── LOGIN ──
app.post('/api/login', (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
    }

    try {
        const result = db.exec(
            "SELECT id, email, full_name, student_id, role, password, grade FROM users WHERE email = ?",
            [email]
        );

        if (result.length === 0 || result[0].values.length === 0) {
            return res.status(401).json({ error: 'Invalid email or password.' });
        }

        const row = result[0].values[0];
        const storedPassword = row[5];

        if (password !== storedPassword) {
            return res.status(401).json({ error: 'Invalid email or password.' });
        }

        // Determine redirect page based on role
        const role = row[4];
        let redirectPage = 'Home.html';
        if (role === 'Admin') redirectPage = 'HomeAdmin.html';
        else if (role === 'Club Administrator') redirectPage = 'HomeAdministrator.html';

        res.json({
            message: 'Login successful!',
            user: {
                id: row[0],
                email: row[1],
                full_name: row[2],
                student_id: row[3],
                role: role,
                grade: row[6]
            },
            redirect: redirectPage
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'An unexpected error occurred.' });
    }
});

// ── GET ALL USERS (Admin only) ──
app.get('/api/users', (req, res) => {
    try {
        const result = db.exec("SELECT id, email, full_name, student_id, role, grade FROM users");
        if (result.length === 0) {
            return res.json([]);
        }
        const users = result[0].values.map(row => ({
            id: row[0],
            email: row[1],
            full_name: row[2],
            student_id: row[3],
            role: row[4],
            grade: row[5]
        }));
        res.json(users);
    } catch (err) {
        console.error('Get users error:', err);
        res.status(500).json({ error: 'Failed to fetch users.' });
    }
});

// ── UPDATE USER ROLE (Admin only) ──
app.put('/api/users/:id/role', (req, res) => {
    const userId = parseInt(req.params.id);
    const { role } = req.body;

    const validRoles = ['Student', 'Club Administrator', 'Admin'];
    if (!validRoles.includes(role)) {
        return res.status(400).json({ error: 'Invalid role.' });
    }

    try {
        db.run("UPDATE users SET role = ? WHERE id = ?", [role, userId]);
        saveDB();
        res.json({ message: 'Role updated successfully.' });
    } catch (err) {
        console.error('Update role error:', err);
        res.status(500).json({ error: 'Failed to update role.' });
    }
});

// ── ADMIN EDIT USER (all fields) ──
app.put('/api/users/:id/admin', (req, res) => {
    const userId = parseInt(req.params.id);
    const { full_name, email, student_id, grade, role } = req.body;

    if (!full_name || !email || !student_id || !grade || !role) {
        return res.status(400).json({ error: 'All fields are required.' });
    }

    const validRoles = ['Student', 'Club Administrator', 'Admin'];
    if (!validRoles.includes(role)) {
        return res.status(400).json({ error: 'Invalid role.' });
    }

    const validGrades = ['Freshman', 'Sophomore', 'Junior', 'Senior'];
    if (!validGrades.includes(grade)) {
        return res.status(400).json({ error: 'Invalid grade.' });
    }

    try {
        // Check user exists
        const existing = db.exec("SELECT id FROM users WHERE id = ?", [userId]);
        if (existing.length === 0 || existing[0].values.length === 0) {
            return res.status(404).json({ error: 'User not found.' });
        }

        // Check for duplicate email (excluding current user)
        const dupEmail = db.exec("SELECT id FROM users WHERE email = ? AND id != ?", [email, userId]);
        if (dupEmail.length > 0 && dupEmail[0].values.length > 0) {
            return res.status(409).json({ error: 'Another account with this email already exists.' });
        }

        // Check for duplicate student ID (excluding current user)
        const dupSid = db.exec("SELECT id FROM users WHERE student_id = ? AND id != ?", [student_id, userId]);
        if (dupSid.length > 0 && dupSid[0].values.length > 0) {
            return res.status(409).json({ error: 'Another account with this Student ID already exists.' });
        }

        db.run(
            "UPDATE users SET full_name = ?, email = ?, student_id = ?, grade = ?, role = ? WHERE id = ?",
            [full_name, email, student_id, grade, role, userId]
        );
        saveDB();

        res.json({ message: 'Account updated successfully.' });
    } catch (err) {
        console.error('Admin edit user error:', err);
        res.status(500).json({ error: 'Failed to update account.' });
    }
});

// ── UPDATE USER SETTINGS ──
app.put('/api/users/:id', (req, res) => {
    const userId = parseInt(req.params.id);
    const { full_name, email, currentPassword, newPassword } = req.body;

    try {
        // Get current user data
        const result = db.exec("SELECT id, password FROM users WHERE id = ?", [userId]);
        if (result.length === 0 || result[0].values.length === 0) {
            return res.status(404).json({ error: 'User not found.' });
        }

        const storedPassword = result[0].values[0][1];

        // If changing password, verify current password
        if (newPassword) {
            if (!currentPassword) {
                return res.status(400).json({ error: 'Current password is required to set a new password.' });
            }
            if (currentPassword !== storedPassword) {
                return res.status(401).json({ error: 'Current password is incorrect.' });
            }
            db.run("UPDATE users SET full_name = ?, email = ?, password = ? WHERE id = ?",
                [full_name, email, newPassword, userId]);
        } else {
            db.run("UPDATE users SET full_name = ?, email = ? WHERE id = ?",
                [full_name, email, userId]);
        }

        saveDB();

        // Return updated user data
        const updated = db.exec("SELECT id, email, full_name, student_id, role, grade FROM users WHERE id = ?", [userId]);
        const row = updated[0].values[0];
        res.json({
            message: 'Settings updated successfully!',
            user: { id: row[0], email: row[1], full_name: row[2], student_id: row[3], role: row[4], grade: row[5] }
        });
    } catch (err) {
        console.error('Update settings error:', err);
        res.status(500).json({ error: 'Failed to update settings.' });
    }
});

// ── SUBMIT APPLICATION (Student) ──
app.post('/api/applications', (req, res) => {
    const { user_id, full_name, student_id, email, grade, club_name, reason } = req.body;

    if (!user_id || !full_name || !student_id || !email || !grade || !club_name || !reason) {
        return res.status(400).json({ error: 'All fields are required.' });
    }

    try {
        // Check if user already has a pending application for this club
        const existing = db.exec(
            "SELECT id FROM club_applications WHERE user_id = ? AND club_name = ? AND status = 'Pending'",
            [user_id, club_name]
        );
        if (existing.length > 0 && existing[0].values.length > 0) {
            return res.status(409).json({ error: 'You already have a pending application for this club.' });
        }

        // Check grade requirement
        const gradeOrder = { 'Freshman': 0, 'Sophomore': 1, 'Junior': 2, 'Senior': 3 };
        const clubResult = db.exec("SELECT min_grade FROM clubs WHERE name = ?", [club_name]);
        if (clubResult.length > 0 && clubResult[0].values.length > 0) {
            const minGrade = clubResult[0].values[0][0];
            if (minGrade && gradeOrder[grade] < gradeOrder[minGrade]) {
                return res.status(403).json({ error: `This club requires ${minGrade} or higher to apply.` });
            }
        }

        db.run(
            "INSERT INTO club_applications (user_id, full_name, student_id, email, grade, club_name, reason) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [user_id, full_name, student_id, email, grade, club_name, reason]
        );
        saveDB();

        res.status(201).json({ message: 'Application submitted successfully!' });
    } catch (err) {
        console.error('Submit application error:', err);
        res.status(500).json({ error: 'Failed to submit application.' });
    }
});

// ── GET ALL PENDING APPLICATIONS (Admin / Club Administrator) ──
app.get('/api/applications', (req, res) => {
    try {
        const result = db.exec(
            "SELECT id, user_id, full_name, student_id, email, grade, club_name, reason, status, applied_at FROM club_applications WHERE status = 'Pending' ORDER BY applied_at DESC"
        );
        if (result.length === 0) {
            return res.json([]);
        }
        const applications = result[0].values.map(row => ({
            id: row[0],
            user_id: row[1],
            full_name: row[2],
            student_id: row[3],
            email: row[4],
            grade: row[5],
            club_name: row[6],
            reason: row[7],
            status: row[8],
            applied_at: row[9]
        }));
        res.json(applications);
    } catch (err) {
        console.error('Get applications error:', err);
        res.status(500).json({ error: 'Failed to fetch applications.' });
    }
});

// ── UPDATE APPLICATION STATUS (Admin / Club Administrator) ──
app.put('/api/applications/:id/status', (req, res) => {
    const appId = parseInt(req.params.id);
    const { status } = req.body;

    const validStatuses = ['Approved', 'Declined'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid status. Must be Approved or Declined.' });
    }

    try {
        // Fetch the full application
        const appResult = db.exec("SELECT id, user_id, club_name FROM club_applications WHERE id = ? AND status = 'Pending'", [appId]);
        if (appResult.length === 0 || appResult[0].values.length === 0) {
            return res.status(404).json({ error: 'Pending application not found.' });
        }

        const userId = appResult[0].values[0][1];
        const clubName = appResult[0].values[0][2];

        if (status === 'Approved') {
            // Check the club has free spaces
            const clubResult = db.exec("SELECT max_spaces, used_spaces FROM clubs WHERE name = ?", [clubName]);
            if (clubResult.length === 0 || clubResult[0].values.length === 0) {
                return res.status(404).json({ error: 'Club not found.' });
            }
            const maxSpaces = clubResult[0].values[0][0];
            const usedSpaces = clubResult[0].values[0][1];
            if (usedSpaces >= maxSpaces) {
                return res.status(400).json({ error: 'Cannot approve — this club is full.' });
            }

            // Check user is not already a member
            const memberCheck = db.exec("SELECT id FROM club_members WHERE user_id = ? AND club_name = ?", [userId, clubName]);
            if (memberCheck.length > 0 && memberCheck[0].values.length > 0) {
                return res.status(409).json({ error: 'This student is already a member of this club.' });
            }

            // Insert membership and increment used_spaces
            db.run("INSERT INTO club_members (user_id, club_name) VALUES (?, ?)", [userId, clubName]);
            db.run("UPDATE clubs SET used_spaces = used_spaces + 1 WHERE name = ?", [clubName]);
        }

        db.run("UPDATE club_applications SET status = ? WHERE id = ?", [status, appId]);
        saveDB();

        res.json({ message: `Application ${status.toLowerCase()} successfully.` });
    } catch (err) {
        console.error('Update application status error:', err);
        res.status(500).json({ error: 'Failed to update application status.' });
    }
});

// ── GET USER'S APPLICATIONS (Student) ──
app.get('/api/applications/user/:userId', (req, res) => {
    const userId = parseInt(req.params.userId);

    try {
        const result = db.exec(
            "SELECT id, club_name, status, applied_at, reason FROM club_applications WHERE user_id = ? ORDER BY applied_at DESC",
            [userId]
        );
        if (result.length === 0) {
            return res.json([]);
        }
        const applications = result[0].values.map(row => ({
            id: row[0],
            club_name: row[1],
            status: row[2],
            applied_at: row[3],
            reason: row[4]
        }));
        res.json(applications);
    } catch (err) {
        console.error('Get user applications error:', err);
        res.status(500).json({ error: 'Failed to fetch applications.' });
    }
});

// ── GET USER'S CLUB MEMBERSHIPS ──
app.get('/api/memberships/user/:userId', (req, res) => {
    const userId = parseInt(req.params.userId);

    try {
        const result = db.exec(
            "SELECT cm.id, cm.club_name, cm.joined_at, c.category, c.day, c.administrator FROM club_members cm LEFT JOIN clubs c ON cm.club_name = c.name WHERE cm.user_id = ? ORDER BY cm.joined_at DESC",
            [userId]
        );
        if (result.length === 0) {
            return res.json([]);
        }
        const memberships = result[0].values.map(row => ({
            id: row[0],
            club_name: row[1],
            joined_at: row[2],
            category: row[3],
            day: row[4],
            administrator: row[5]
        }));
        res.json(memberships);
    } catch (err) {
        console.error('Get user memberships error:', err);
        res.status(500).json({ error: 'Failed to fetch memberships.' });
    }
});

// ── GET CLUB MEMBERS ──
app.get('/api/memberships/club/:clubName', (req, res) => {
    const clubName = decodeURIComponent(req.params.clubName);

    try {
        const result = db.exec(
            "SELECT cm.id, cm.user_id, u.full_name, u.student_id, u.email, cm.joined_at FROM club_members cm LEFT JOIN users u ON cm.user_id = u.id WHERE cm.club_name = ? ORDER BY cm.joined_at DESC",
            [clubName]
        );
        if (result.length === 0) {
            return res.json([]);
        }
        const members = result[0].values.map(row => ({
            id: row[0],
            user_id: row[1],
            full_name: row[2],
            student_id: row[3],
            email: row[4],
            joined_at: row[5]
        }));
        res.json(members);
    } catch (err) {
        console.error('Get club members error:', err);
        res.status(500).json({ error: 'Failed to fetch members.' });
    }
});

// ── GET SINGLE CLUB DETAIL ──
app.get('/api/clubs/:id/detail', (req, res) => {
    const clubId = parseInt(req.params.id);

    try {
        const result = db.exec(
            "SELECT id, name, description, category, administrator, day, max_spaces, used_spaces, min_grade, created_by, detailed_description FROM clubs WHERE id = ?",
            [clubId]
        );
        if (result.length === 0 || result[0].values.length === 0) {
            return res.status(404).json({ error: 'Club not found.' });
        }

        const row = result[0].values[0];
        const club = {
            id: row[0], name: row[1], description: row[2], category: row[3],
            administrator: row[4], day: row[5], max_spaces: row[6], used_spaces: row[7],
            min_grade: row[8], created_by: row[9], detailed_description: row[10]
        };

        // Get images
        const imgResult = db.exec(
            "SELECT id, filename, uploaded_at FROM club_images WHERE club_id = ? ORDER BY uploaded_at DESC",
            [clubId]
        );
        club.images = imgResult.length > 0 ? imgResult[0].values.map(r => ({
            id: r[0], filename: r[1], uploaded_at: r[2]
        })) : [];

        res.json(club);
    } catch (err) {
        console.error('Get club detail error:', err);
        res.status(500).json({ error: 'Failed to fetch club details.' });
    }
});

// ── UPDATE CLUB DETAILED DESCRIPTION ──
app.put('/api/clubs/:id/details', (req, res) => {
    const clubId = parseInt(req.params.id);
    const { detailed_description } = req.body;

    try {
        const existing = db.exec("SELECT id FROM clubs WHERE id = ?", [clubId]);
        if (existing.length === 0 || existing[0].values.length === 0) {
            return res.status(404).json({ error: 'Club not found.' });
        }

        db.run("UPDATE clubs SET detailed_description = ? WHERE id = ?", [detailed_description || null, clubId]);
        saveDB();

        res.json({ message: 'Club details updated successfully.' });
    } catch (err) {
        console.error('Update club details error:', err);
        res.status(500).json({ error: 'Failed to update club details.' });
    }
});

// ── UPLOAD CLUB IMAGE ──
app.post('/api/clubs/:id/images', (req, res) => {
    const clubId = parseInt(req.params.id);
    const { image_data, filename } = req.body;

    if (!image_data || !filename) {
        return res.status(400).json({ error: 'Image data and filename are required.' });
    }

    try {
        const existing = db.exec("SELECT id FROM clubs WHERE id = ?", [clubId]);
        if (existing.length === 0 || existing[0].values.length === 0) {
            return res.status(404).json({ error: 'Club not found.' });
        }

        // Limit to 10 images per club
        const imgCount = db.exec("SELECT COUNT(*) FROM club_images WHERE club_id = ?", [clubId]);
        if (imgCount.length > 0 && imgCount[0].values[0][0] >= 10) {
            return res.status(400).json({ error: 'Maximum 10 images per club.' });
        }

        db.run(
            "INSERT INTO club_images (club_id, image_data, filename) VALUES (?, ?, ?)",
            [clubId, image_data, filename]
        );
        saveDB();

        res.status(201).json({ message: 'Image uploaded successfully.' });
    } catch (err) {
        console.error('Upload image error:', err);
        res.status(500).json({ error: 'Failed to upload image.' });
    }
});

// ── GET CLUB IMAGE ──
app.get('/api/clubs/:clubId/images/:imageId', (req, res) => {
    const clubId = parseInt(req.params.clubId);
    const imageId = parseInt(req.params.imageId);

    try {
        const result = db.exec(
            "SELECT image_data FROM club_images WHERE id = ? AND club_id = ?",
            [imageId, clubId]
        );
        if (result.length === 0 || result[0].values.length === 0) {
            return res.status(404).json({ error: 'Image not found.' });
        }

        const imageData = result[0].values[0][0];
        // imageData is a base64 data URI (e.g. data:image/png;base64,...)
        res.json({ image_data: imageData });
    } catch (err) {
        console.error('Get image error:', err);
        res.status(500).json({ error: 'Failed to fetch image.' });
    }
});

// ── DELETE CLUB IMAGE ──
app.delete('/api/clubs/:clubId/images/:imageId', (req, res) => {
    const clubId = parseInt(req.params.clubId);
    const imageId = parseInt(req.params.imageId);

    try {
        const existing = db.exec(
            "SELECT id FROM club_images WHERE id = ? AND club_id = ?",
            [imageId, clubId]
        );
        if (existing.length === 0 || existing[0].values.length === 0) {
            return res.status(404).json({ error: 'Image not found.' });
        }

        db.run("DELETE FROM club_images WHERE id = ? AND club_id = ?", [imageId, clubId]);
        saveDB();

        res.json({ message: 'Image deleted successfully.' });
    } catch (err) {
        console.error('Delete image error:', err);
        res.status(500).json({ error: 'Failed to delete image.' });
    }
});

// Start server
initDB().then(() => {
    app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
        console.log(`Open http://localhost:${PORT}/SignUp.html to create an account`);
        console.log(`Open http://localhost:${PORT}/Login.html to sign in`);
    });
});
