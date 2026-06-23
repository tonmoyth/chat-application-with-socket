import { io, Socket } from 'socket.io-client';

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || 'http://localhost:4000')
    .replace(/\/api\/auth\/?$/, '')
    .replace(/\/$/, '');

export interface ChatMessage {
    id: string;
    text: string;
    senderId: string;
    senderName: string;
    timestamp: number;
    receiverId?: string;
}

export interface SystemMessage {
    id: string;
    text: string;
    timestamp: number;
}

export interface OnlineUser {
    userId: string;
    username: string;
}

interface ServerToClientEvents {
    current_user: (user: OnlineUser) => void;
    receive_message: (message: ChatMessage) => void;
    receive_private_message: (message: ChatMessage) => void;
    system_message: (message: SystemMessage) => void;
    user_count: (count: number) => void;
    online_users: (users: OnlineUser[]) => void;
    message_history: (messages: ChatMessage[]) => void;
    typing_update: (typingUsers: string[]) => void;
}

interface ClientToServerEvents {
    send_message: (text: string) => void;
    send_private_message: (data: { receiverId: string; text: string }) => void;
    typing_start: () => void;
    typing_stop: () => void;
}


export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(
    SERVER_URL,
    {
        autoConnect: false,
    }
);

export function connectWithToken(token: string) {
    socket.auth = { token };
    socket.connect();
}
