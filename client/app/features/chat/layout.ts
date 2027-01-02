import { context, platform } from "nsh";

// Compact desktop windows keep desktop controls. An embedded conversation can
// request the phone layout independently of the native host's window size.
export const ChatLayout = context<"desktop" | "mobile">(platform.desktop ? "desktop" : "mobile");
