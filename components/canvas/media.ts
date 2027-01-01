/**
 * Files added in the online editor get their final /media path right away, but only exist
 * there once published. Until then this maps the path to the copy in the browser.
 */
const local = new Map<string, string>();
export const setLocalMedia = (path: string, url: string) => local.set(path, url);
export const mediaUrl = <T extends string | undefined>(src: T): T => ((src && local.get(src)) || src) as T;
