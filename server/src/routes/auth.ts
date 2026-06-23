import { Router, Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { prisma } from '../db';
import { signToken, verifyToken } from '../auth';


const router = Router();

const SALT_ROUNDS = 10;

router.post('/register', async (req: Request, res: Response) => {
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
        const existingUser = await prisma.user.findUnique({ where: { username } });
        if (existingUser) {
            return res.status(409).json({ error: 'Username already taken' });
        }

        const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

        const user = await prisma.user.create({
            data: { username, passwordHash },
        });

        const token = signToken({ userId: user.id, username: user.username });

        res.status(201).json({ token, username: user.username, userId: user.id });
    } catch (err) {
        console.error('Register error:', err);
        res.status(500).json({ error: 'Something went wrong' });
    }
});

router.post('/login', async (req: Request, res: Response) => {
    const { username, password } = req.body ?? {};

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }

    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid input types' });
    }

    try {
        const user = await prisma.user.findUnique({ where: { username } });

        // নিরাপত্তার দিক থেকে গুরুত্বপূর্ণ: user না থাকলেও আর password ভুল হলেও
        // একই generic error message দিচ্ছি, যাতে attacker বুঝতে না পারে username সঠিক কিনা
        if (!user) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        const passwordMatches = await bcrypt.compare(password, user.passwordHash);
        if (!passwordMatches) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        const token = signToken({ userId: user.id, username: user.username });

        res.status(200).json({ token, username: user.username, userId: user.id });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Something went wrong' });
    }
});

export const authRoutes = router;

// simple verify endpoint so clients can confirm a token without opening a socket
router.get('/verify', (req: Request, res: Response) => {
    const authHeader = (req.headers.authorization as string) || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : (req.query.token as string | undefined);

    if (!token) {
        return res.status(400).json({ error: 'Token required' });
    }

    try {
        const payload = verifyToken(token);
        return res.status(200).json({ valid: true, payload });
    } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired token' });
    }
});
