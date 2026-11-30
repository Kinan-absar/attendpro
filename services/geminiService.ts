import { auth } from '../firebase';
import { AttendanceRecord } from '../types';

export const geminiService = {
  analyzeAttendance: async (history: AttendanceRecord[]) => {
    const historySummary = history
      .slice(0, 15)
      .filter((r) => r.checkOut)
      .map((r) => ({
        checkIn: r.checkIn instanceof Date ? r.checkIn.toISOString() : r.checkIn,
        checkOut: r.checkOut instanceof Date ? r.checkOut.toISOString() : r.checkOut,
        duration: r.duration,
      }));

    if (historySummary.length === 0) return null;

    const idToken = await auth.currentUser?.getIdToken();
    const response = await fetch('/api/ai/analyze-attendance', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ history: historySummary }),
    });

    if (!response.ok) {
      return null;
    }

    return response.json();
  },
};
