const SERVER_URL = (import.meta.env.VITE_SERVER_URL || 'http://localhost:4000')
    .replace(/\/api\/auth\/?$/, '')
    .replace(/\/$/, '');
const API_BASE = `${SERVER_URL}/api/auth`;

interface AuthResponse {
    token: string;
    username: string;
    userId: string;
}

interface AuthError {
    error: string;
}

export async function register(
    username: string,
    password: string
): Promise<AuthResponse> {
    let res: Response;
    try {
        res = await fetch(`${API_BASE}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
        });
    } catch {
        throw new Error('Cannot connect to backend. Please start the server.');
    }

    const data = await res.json();

    if (!res.ok) {
        throw new Error((data as AuthError).error || 'Registration failed');
    }

    return data as AuthResponse;
}

export async function login(
    username: string,
    password: string
): Promise<AuthResponse> {
    let res: Response;
    try {
        res = await fetch(`${API_BASE}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
        });
    } catch {
        throw new Error('Cannot connect to backend. Please start the server.');
    }

    const data = await res.json();

    if (!res.ok) {
        throw new Error((data as AuthError).error || 'Login failed');
    }

    return data as AuthResponse;
}

export async function verifyTokenOnServer(token: string): Promise<{ valid: boolean; payload?: any }> {
    try {
        const res = await fetch(`${API_BASE}/verify`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return { valid: false };
        const data = await res.json();
        return { valid: true, payload: data.payload };
    } catch {
        return { valid: false };
    }
}
