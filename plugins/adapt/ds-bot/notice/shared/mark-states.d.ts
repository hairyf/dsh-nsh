export declare const MARK_STATES: string[];
export declare const RUNNING_STATES: Set<string>;
export declare const botState: (running: any, activity: any, alert: any, { failed, background, replied }?: {
    background?: boolean | undefined;
    failed?: boolean | undefined;
    replied?: boolean | undefined;
}) => any;
export declare const toolState: (name: any) => "searching" | "sending" | "working";
export declare const avatarBadge: (state: any, { main, admin, badge }?: {
    admin?: boolean | undefined;
    badge?: boolean | undefined;
    main?: boolean | undefined;
}) => "admin" | "alert" | "main" | "working" | null;
export declare const isBrowserHandoff: (hold: any) => boolean;
export declare const isComputerHandoff: (hold: any) => boolean;
