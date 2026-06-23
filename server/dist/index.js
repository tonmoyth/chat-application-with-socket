"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const http_1 = require("http");
const socket_io_1 = require("socket.io");
const cors_1 = __importDefault(require("cors"));
const crypto_1 = require("crypto");
const db_1 = require("./db");
const auth_1 = require("./auth");
const auth_2 = require("./routes/auth");
const app = (0, express_1.default)();
app.use((0, cors_1.default)());
app.use(express_1.default.json());
app.use('/api/auth', auth_2.authRoutes);
app.get('/', (req, res) => {
    res.send('Hello from the Socket.IO chat server!');
});
const httpServer = (0, http_1.createServer)(app);
const io = new socket_io_1.Server(httpServer, {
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
        const payload = (0, auth_1.verifyToken)(token);
        socket.data.userId = payload.userId;
        socket.data.username = payload.username;
        next();
    }
    catch (err) {
        next(new Error('Invalid or expired token'));
    }
});
const HISTORY_LIMIT = 50;
const onlineUsers = new Map(); // userId -> active socket count
const usernameByUserId = new Map(); // userId -> username (DM list দেখানোর জন্য)
const typingUsers = new Map();
function broadcastUserCount() {
    io.emit('user_count', onlineUsers.size);
}
function broadcastOnlineUsersList() {
    const list = Array.from(usernameByUserId.entries()).map(([userId, username]) => ({ userId, username }));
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
            id: (0, crypto_1.randomUUID)(),
            text: `${username} যোগ দিয়েছে`,
            timestamp: Date.now(),
        });
    }
    broadcastUserCount();
    broadcastOnlineUsersList(); // নতুন: কে DM করার জন্য available তা সবাইকে জানাও
    // গ্লোবাল চ্যাট হিস্ট্রি লোড করা (শুধু public মেসেজ, DM বাদ দিয়ে)
    (async () => {
        try {
            const recentMessages = await db_1.prisma.message.findMany({
                where: { receiverId: null }, // নতুন: শুধু public মেসেজ
                orderBy: { createdAt: 'desc' },
                take: HISTORY_LIMIT,
                include: { sender: true },
            });
            const formatted = recentMessages.reverse().map((msg) => ({
                id: msg.id,
                text: msg.text,
                senderId: msg.senderId,
                senderName: msg.sender.username,
                timestamp: msg.createdAt.getTime(),
            }));
            socket.emit('message_history', formatted);
        }
        catch (err) {
            console.error('Failed to fetch message history:', err);
        }
    })();
    socket.on('send_message', async (text) => {
        const message = {
            id: (0, crypto_1.randomUUID)(),
            text,
            senderId: userId,
            senderName: username,
            timestamp: Date.now(),
        };
        io.emit('receive_message', message);
        try {
            await db_1.prisma.message.create({
                data: {
                    id: message.id,
                    text: message.text,
                    senderId: userId,
                    // receiverId দিচ্ছি না, তাই এটা null থাকবে = public message
                },
            });
        }
        catch (err) {
            console.error('Failed to save message:', err);
        }
    });
    // --- নতুন: প্রাইভেট মেসেজ হ্যান্ডলার ---
    socket.on('send_private_message', async ({ receiverId, text }) => {
        // নিজেকে নিজে DM পাঠানো আটকাই
        if (receiverId === userId)
            return;
        const message = {
            id: (0, crypto_1.randomUUID)(),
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
            await db_1.prisma.message.create({
                data: {
                    id: message.id,
                    text: message.text,
                    senderId: userId,
                    receiverId,
                },
            });
        }
        catch (err) {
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
                id: (0, crypto_1.randomUUID)(),
                text: `${username} চলে গেছে`,
                timestamp: Date.now(),
            });
        }
        else {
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
