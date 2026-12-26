export declare const LOCAL_AGENT_FAILURE_CODES: Set<string>;
export declare const LOCAL_AGENT_HOST_REASON_CODES: Set<string>;
export declare const LOCAL_AGENT_DETAIL_WRAPPERS: RegExp[];
export declare const LOCAL_AGENT_PROFILE_REMOVED: RegExp;
export declare const FAILURE_SHORT_LABELS: {
    MISSING_CREDENTIAL: string;
    INVALID_CREDENTIAL: string;
    AUTH: string;
    CONTENT_POLICY: string;
    CONTENT_REFUSED: string;
    INPUT_CONTENT_BLOCKED: string;
    QUOTA: string;
    ACCOUNT_QUOTA: string;
    ACCOUNT_SIGN_IN_REQUIRED: string;
    ACCOUNT_SIGNED_OUT: string;
    ACCOUNT_TOKEN_INVALID: string;
    RATE_LIMIT: string;
    CONTEXT_WINDOW_EXCEEDED: string;
    IMAGE_REQUEST_TOO_LARGE: string;
    REQUEST_TOO_LARGE: string;
    TOOL_HISTORY_INVALID: string;
    LOCAL_AGENT_SESSION_LOST: string;
    LOCAL_AGENT_MISSING: string;
    LOCAL_AGENT_SIGNIN: string;
    LOCAL_AGENT_QUOTA: string;
    LOCAL_AGENT_BUSY: string;
    LOCAL_AGENT_EXIT: string;
    LOCAL_AGENT_ERROR: string;
    LOCAL_AGENT_MODEL: string;
    LOCAL_AGENT_MODE: string;
    INVALID_REQUEST: string;
    BAD_REQUEST: string;
    SERVER: string;
    NO_ADAPTER: string;
    UNKNOWN_MODEL: string;
    MODEL_UNSUPPORTED: string;
    UNSUPPORTED_CONTENT: string;
    UNSUPPORTED_OPTION: string;
    UNSUPPORTED_REASONING_EFFORT: string;
    EMPTY_RESPONSE: string;
    STREAM_CLOSED: string;
    INVALID_TOOL_ARGUMENTS: string;
    MALFORMED_RESPONSE: string;
    INVALID_REPLAY_STATE: string;
    INVALID_CONFIG: string;
    CLIENT_UPGRADE_REQUIRED: string;
    TIMEOUT: string;
    TRANSPORT: string;
    INTERRUPTED: string;
    MODEL_SWITCH_COMPACTION_FAILED: string;
    TURN_PAUSED_LOOP: string;
    TURN_PAUSED_SWITCH_LIMIT: string;
    COORDINATION: string;
    SESSION: string;
    SESSION_RESET: string;
};
export declare const DETAIL_BEARING_CODES: Set<string>;
/**
 * @param {string | undefined} code
 * @param {number | string | undefined} [status]
 * @returns {boolean}
 */
export declare function isAuthLikeFailure(code: string | undefined, status?: number | string | undefined): boolean;
/**
 * @param {string | undefined} code
 * @param {number | string | undefined} [status]
 * @param {string | undefined} [message]
 * @returns {boolean}
 */
export declare function shouldShowProviderReason(code: string | undefined, status?: number | string | undefined, message?: string | undefined): boolean;
export declare const PROVIDER_REASON_MAX = 180;
export declare function jsonEmbeddedReason(text: any): any;
export declare function htmlEmbeddedReason(text: any): any;
/**
 * @param {string} rawText
 * @param {{ code?: string }} [options]
 * @returns {string}
 */
export declare function extractEmbeddedReason(rawText: string, { code }?: {
    code?: string;
}): string;
export declare function extractLocalAgentDetail(message: any): string | null;
export declare const GENERIC_NOISE_MESSAGE: RegExp;
/**
 * @param {string} raw
 * @param {{ code?: string, max?: number | false }} [options]
 * @returns {string}
 */
export declare function extractFailureReason(raw: string, { code, max }?: {
    code?: string;
    max?: number | false;
}): string;
