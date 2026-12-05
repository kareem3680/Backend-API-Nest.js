// Query strings can carry search terms such as names or emails; logs keep the path only.
export const requestPath = (url: string): string => url.split('?', 1)[0];
