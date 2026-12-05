import { useState, useEffect } from 'react';

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

export interface GreetingInfo {
  emoji: string;
  greeting: string;
  period: GreetingPeriod;
}

/**
 * Calculates greeting and emoji according to strict AcademicCore time rules:
 * - 5:00 AM – 11:59 AM: 👋 Good Morning
 * - 12:00 PM – 4:59 PM: ☀️ Good Afternoon
 * - 5:00 PM – 8:59 PM: 🌆 Good Evening
 * - 9:00 PM – 4:59 AM: 🌙 Good Night
 *
 * Uses the user's actual local device time.
 */
export function getGreetingForDate(date: Date = new Date()): GreetingInfo {
  const hours = date.getHours();

  if (hours >= 5 && hours < 12) {
    return { emoji: '👋', greeting: 'Good Morning', period: 'morning' };
  } else if (hours >= 12 && hours < 17) {
    return { emoji: '☀️', greeting: 'Good Afternoon', period: 'afternoon' };
  } else if (hours >= 17 && hours < 21) {
    return { emoji: '🌆', greeting: 'Good Evening', period: 'evening' };
  } else {
    // 21:00 to 04:59 (9:00 PM - 4:59 AM)
    return { emoji: '🌙', greeting: 'Good Night', period: 'night' };
  }
}

/**
 * Resolves the authenticated user's actual display name from their profile.
 * - Extracts a clean, human name (e.g., "Dr. Vikram", "Aarav", "Sarah")
 * - Handles titles like Dr. / Prof. gracefully
 * - Prevents literal 'undefined', 'null', or empty values from leaking into UI
 * - If unavailable, uses the provided role-specific fallback title (or empty string)
 */
export function resolveGreetingDisplayName(
  rawName?: string | null,
  fallbackTitle?: string
): string {
  if (!rawName) return fallbackTitle || '';
  const trimmed = rawName.trim();
  if (
    !trimmed ||
    trimmed.toLowerCase() === 'undefined' ||
    trimmed.toLowerCase() === 'null' ||
    trimmed.toLowerCase() === 'n/a'
  ) {
    return fallbackTitle || '';
  }

  // If user has a name with honorific/title (e.g. "Dr. Vikram K" or "Prof. Ananya"), keep title + first name
  const parts = trimmed.split(/\s+/);
  if (parts.length > 1 && /^(dr\.|prof\.|mr\.|mrs\.|ms\.)/i.test(parts[0])) {
    return `${parts[0]} ${parts[1]}`;
  }

  // Single word or first name
  return parts[0] || trimmed;
}

/**
 * Dynamic greeting hook that keeps the greeting updated in real-time.
 * Automatically recalculates when time period changes or crossing midnight,
 * even if the dashboard remains open. Avoids unnecessary re-renders.
 */
export function useDynamicGreeting(
  currentUser?: { name?: string; role?: string } | null,
  fallbackTitle?: string
) {
  const [greetingState, setGreetingState] = useState(() => {
    const info = getGreetingForDate(new Date());
    const name = resolveGreetingDisplayName(currentUser?.name, fallbackTitle);
    return {
      emoji: info.emoji,
      greeting: info.greeting,
      displayName: name,
      period: info.period
    };
  });

  useEffect(() => {
    const updateGreeting = () => {
      const now = new Date();
      const info = getGreetingForDate(now);
      const name = resolveGreetingDisplayName(currentUser?.name, fallbackTitle);

      setGreetingState(prev => {
        if (
          prev.emoji === info.emoji &&
          prev.greeting === info.greeting &&
          prev.displayName === name &&
          prev.period === info.period
        ) {
          return prev; // Zero unnecessary re-render
        }
        return {
          emoji: info.emoji,
          greeting: info.greeting,
          displayName: name,
          period: info.period
        };
      });
    };

    // Immediately evaluate on mount / when currentUser updates
    updateGreeting();

    // Check periodically every 15 seconds to catch transitions smoothly without CPU overhead
    const interval = setInterval(updateGreeting, 15000);

    // Also update immediately if user wakes laptop or switches back to tab
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        updateGreeting();
      }
    };

    window.addEventListener('focus', updateGreeting);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', updateGreeting);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [currentUser?.name, fallbackTitle]);

  return greetingState;
}
