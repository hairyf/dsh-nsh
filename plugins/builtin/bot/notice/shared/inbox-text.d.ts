/** The groups, in the order they are worked, with their titles. */
export declare const INBOX_SECTIONS: string[][];
/** The item's tag key, before `t`: what kind of thing waits. */
export declare const inboxTag: (item: any) => any;
/**
 * One line that says what the item is about, in the user's language around the item's
 * own words.
 * @param {object} item an item of the host's inbox list
 * @param {(key: string, params?: Record<string, string | number>) => string} t
 * @param {(botId: string) => string | undefined} [nameOf] a Bot's name, for paused hand-offs
 */
export declare function inboxSummary(item: object, t: (key: string, params?: Record<string, string | number>) => string, nameOf?: (botId: string) => string | undefined): any;
