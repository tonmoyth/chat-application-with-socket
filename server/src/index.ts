import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { randomUUID } from 'crypto';
import { prisma } from './db';

import { verifyToken } from './auth';
import type {
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData,
    ChatMessage,
    OnlineUser,
} from './types';
import { authRoutes } from './routes/auth';

const app = express();
app.use(cors());
app.use(express.json());

app.use('/api/auth', authRoutes);

app.get('/', (req, res) => {
    res.send('Hello from the Socket.IO chat server!');
});

const httpServer = createServer(app);

const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
>(httpServer, {
    cors: {
        origin: process.env.CLIENT_URL
            ? process.env.CLIENT_URL.split(',').map((origin) => origin.trim())
            : '*',
        methods: ['GET', 'POST'],
    },
});

io.use((socket, next) => {
    const token = socket.handshake.auth.token;

    if (!token) {
        return next(new Error('Authentication required'));
    }

    try {
        const payload = verifyToken(token);
        socket.data.userId = payload.userId;
        socket.data.username = payload.username;
        next();
    } catch (err) {
        console.error('Token verification failed during socket auth:', err);
        next(new Error('Invalid or expired token'));
    }
});

const HISTORY_LIMIT = 50;

const onlineUsers = new Map<string, number>(); // userId -> active socket count
const usernameByUserId = new Map<string, string>(); // userId -> username (DM list দেখানোর জন্য)
const typingUsers = new Map<string, string>();

function broadcastUserCount() {
    io.emit('user_count', onlineUsers.size);
}

function broadcastOnlineUsersList() {
    const list: OnlineUser[] = Array.from(usernameByUserId.entries()).map(
        ([userId, username]) => ({ userId, username })
    );
    io.emit('online_users', list);
}

function broadcastTypingUsers() {
    io.emit('typing_update', Array.from(typingUsers.values()));
}

io.on('connection', (socket) => {
    const { userId, username } = socket.data;

    console.log(`${username} connected (${socket.id}, userId: ${userId})`);

    socket.emit('current_user', { userId, username });

    // --- নতুন: এই ইউজারের নিজস্ব private room-এ join করাও ---
    // এখন এই userId দিয়ে যত খুশি socket থাকুক, সবাই এই room-এ আছে
    socket.join(userId);

    const existingCount = onlineUsers.get(userId) ?? 0;
    onlineUsers.set(userId, existingCount + 1);
    usernameByUserId.set(userId, username);

    if (existingCount === 0) {
        socket.broadcast.emit('system_message', {
            id: randomUUID(),
            text: `${username} যোগ দিয়েছে`,
            timestamp: Date.now(),
        });
    }

    broadcastUserCount();
    broadcastOnlineUsersList(); // নতুন: কে DM করার জন্য available তা সবাইকে জানাও

    // গ্লোবাল চ্যাট হিস্ট্রি লোড করা (শুধু public মেসেজ, DM বাদ দিয়ে)
    (async () => {
        try {
            const recentMessages = await prisma.message.findMany({
                where: { receiverId: null }, // নতুন: শুধু public মেসেজ
                orderBy: { createdAt: 'desc' },
                take: HISTORY_LIMIT,
                include: { sender: true },
            });

            const formatted: ChatMessage[] = recentMessages.reverse().map((msg) => ({
                id: msg.id,
                text: msg.text,
                senderId: msg.senderId,
                senderName: msg.sender.username,
                timestamp: msg.createdAt.getTime(),
            }));

            socket.emit('message_history', formatted);
        } catch (err) {
            console.error('Failed to fetch message history:', err);
        }
    })();

    socket.on('send_message', async (text) => {
        const message: ChatMessage = {
            id: randomUUID(),
            text,
            senderId: userId,
            senderName: username,
            timestamp: Date.now(),
        };

        io.emit('receive_message', message);

        try {
            await prisma.message.create({
                data: {
                    id: message.id,
                    text: message.text,
                    senderId: userId,
                    // receiverId দিচ্ছি না, তাই এটা null থাকবে = public message
                },
            });
        } catch (err) {
            console.error('Failed to save message:', err);
        }
    });

    // --- নতুন: প্রাইভেট মেসেজ হ্যান্ডলার ---
    socket.on('send_private_message', async ({ receiverId, text }) => {
        // নিজেকে নিজে DM পাঠানো আটকাই
        if (receiverId === userId) return;

        const message: ChatMessage = {
            id: randomUUID(),
            text,
            senderId: userId,
            senderName: username,
            timestamp: Date.now(),
            receiverId,
        };

        // receiver-এর room-এ পাঠাই (তার সব ট্যাব/ডিভাইসে পৌঁছাবে)
        io.to(receiverId).emit('receive_private_message', message);

        // sender-কেও নিজের পাঠানো মেসেজ ফেরত দিচ্ছি, যাতে তার নিজের UI-তেও দেখা যায়
        // (sender নিজেও তার own room-এ আছে, তবে স্পষ্টতার জন্য সরাসরি তার room-এও পাঠাচ্ছি)
        io.to(userId).emit('receive_private_message', message);

        try {
            await prisma.message.create({
                data: {
                    id: message.id,
                    text: message.text,
                    senderId: userId,
                    receiverId,
                },
            });
        } catch (err) {
            console.error('Failed to save private message:', err);
        }
    });

    socket.on('typing_start', () => {
        typingUsers.set(userId, username);
        broadcastTypingUsers();
    });

    socket.on('typing_stop', () => {
        typingUsers.delete(userId);
        broadcastTypingUsers();
    });

    socket.on('disconnect', () => {
        console.log(`${username} disconnected (${socket.id})`);

        const currentCount = onlineUsers.get(userId) ?? 1;

        if (currentCount <= 1) {
            onlineUsers.delete(userId);
            usernameByUserId.delete(userId);
            socket.broadcast.emit('system_message', {
                id: randomUUID(),
                text: `${username} চলে গেছে`,
                timestamp: Date.now(),
            });
        } else {
            onlineUsers.set(userId, currentCount - 1);
        }

        broadcastUserCount();
        broadcastOnlineUsersList();

        if (typingUsers.has(userId)) {
            typingUsers.delete(userId);
            broadcastTypingUsers();
        }
    });
});

const PORT = process.env.PORT || 4000;
httpServer.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
