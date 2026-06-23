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

// নতুন: কোন ইউজার অনলাইন আছে তার তালিকা পাঠানোর জন্য shape
export interface OnlineUser {
    userId: string;
    username: string;
}

export interface ClientToServerEvents {
    send_message: (text: string) => void;
    send_private_message: (data: { receiverId: string; text: string }) => void; // নতুন
    typing_start: () => void;
    typing_stop: () => void;
}

export interface ServerToClientEvents {
    current_user: (user: OnlineUser) => void;
    receive_message: (message: ChatMessage) => void;
    receive_private_message: (message: ChatMessage) => void; // নতুন
    system_message: (message: SystemMessage) => void;
    user_count: (count: number) => void;
    online_users: (users: OnlineUser[]) => void; // নতুন: কাদের সাথে DM করা যাবে তার লিস্ট
    message_history: (messages: ChatMessage[]) => void;
    typing_update: (typingUsers: string[]) => void;
}

export interface InterServerEvents { }

export interface SocketData {
    userId: string;
    username: string;
}
