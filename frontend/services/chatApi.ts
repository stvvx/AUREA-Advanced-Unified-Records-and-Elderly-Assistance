import { API_BASE_URL } from './loloApi';

export type ChatMessage = {
  id: string;
  userId: number;
  senderId: number;
  senderRole: 'user' | 'osca admin' | 'super admin' | 'admin';
  senderName: string;
  message: string;
  read: boolean;
  createdAt: string;
};

export type ChatThread = {
  userId: number;
  userName: string;
  avatarUrl?: string | null;
  contact?: string;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderRole: string;
  lastSenderName: string;
  unreadCount: number;
  hasConversation?: boolean;
};

export type ChatContact = {
  userId: number;
  userName: string;
  avatarUrl?: string | null;
  contact?: string;
};

export async function fetchChatMessages(userId: number, token: string): Promise<ChatMessage[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/chat/messages?userId=${userId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to load messages (${res.status})`);
    }
    const data = await res.json();
    return data.messages ?? [];
  } catch (error) {
    console.warn('[ChatApi] fetchChatMessages error:', error);
    return [];
  }
}

export async function sendChatMessage(params: {
  token: string;
  userId: number;
  message: string;
}): Promise<ChatMessage | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/chat/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${params.token}` },
      body: JSON.stringify({ userId: params.userId, message: params.message }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Failed to send message (${res.status})`);
    }
    const data = await res.json();
    return data.message;
  } catch (error) {
    console.warn('[ChatApi] sendChatMessage error:', error);
    throw error;
  }
}

export async function fetchChatThreads(token: string): Promise<ChatThread[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(`${API_BASE_URL}/api/chat/threads`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('Could not load conversations. Please try again.');
    const data = await res.json();
    return data.threads ?? [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchChatContacts(token: string): Promise<ChatContact[]> {
  const res = await fetch(`${API_BASE_URL}/api/chat/contacts`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Could not load the senior directory. Please try again.');
  const data = await res.json();
  return data.contacts ?? [];
}

export async function fetchUnreadCount(token: string): Promise<number> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/chat/unread-count`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return 0;
    const data = await res.json();
    return data.unreadCount ?? 0;
  } catch (error) {
    return 0;
  }
}
