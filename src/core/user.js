/**
 * Every chat app identifies people differently. The core only ever sees this shape:
 *   { platform: 'telegram', userId: '123', chatId: '123', name: 'Karan' }
 * `key` is what the core uses to store history, limits and reminders per person.
 */
export function userKey(user) {
  return `${user.platform}:${user.userId}`;
}
