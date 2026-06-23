"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRoutes = void 0;
const express_1 = require("express");
const bcrypt_1 = __importDefault(require("bcrypt"));
const db_1 = require("../db");
const auth_1 = require("../auth");
const router = (0, express_1.Router)();
const SALT_ROUNDS = 10;
router.post('/register', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }
    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid input types' });
    }
    if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    try {
        // ইউজারনেম আগে থেকেই আছে কিনা চেক করি
        const existingUser = await db_1.prisma.user.findUnique({ where: { username } });
        if (existingUser) {
            return res.status(409).json({ error: 'Username already taken' });
        }
        const passwordHash = await bcrypt_1.default.hash(password, SALT_ROUNDS);
        const user = await db_1.prisma.user.create({
            data: { username, passwordHash },
        });
        const token = (0, auth_1.signToken)({ userId: user.id, username: user.username });
        res.status(201).json({ token, username: user.username, userId: user.id });
    }
    catch (err) {
        console.error('Register error:', err);
        res.status(500).json({ error: 'Something went wrong' });
    }
});
router.post('/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }
    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid input types' });
    }
    try {
        const user = await db_1.prisma.user.findUnique({ where: { username } });
        // নিরাপত্তার দিক থেকে গুরুত্বপূর্ণ: user না থাকলেও আর password ভুল হলেও
        // একই generic error message দিচ্ছি, যাতে attacker বুঝতে না পারে username সঠিক কিনা
        if (!user) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }
        const passwordMatches = await bcrypt_1.default.compare(password, user.passwordHash);
        if (!passwordMatches) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }
        const token = (0, auth_1.signToken)({ userId: user.id, username: user.username });
        res.status(200).json({ token, username: user.username, userId: user.id });
    }
    catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Something went wrong' });
    }
});
exports.authRoutes = router;
