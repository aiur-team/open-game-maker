import { timeAgo } from '../../lib/time-ago';

export const lastSeen = (value: string) => `Last seen ${timeAgo(value, 'short')}`;
