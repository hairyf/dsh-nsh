export declare const CHARACTERS: {
    whale: {
        label: string;
        body: string;
        paints: (string | number)[][];
        shade: string;
        light: string;
        eyes: number[][];
    };
    star: {
        label: string;
        body: string;
        eyes: number[][];
    };
    moon: {
        label: string;
        body: string;
        eyes: number[][];
    };
    cloud: {
        label: string;
        body: string;
        eyes: number[][];
    };
    spark: {
        label: string;
        body: string;
        eyes: number[][];
    };
    bear: {
        label: string;
        body: string;
        eyes: number[][];
    };
    puppy: {
        label: string;
        body: string;
        eyes: number[][];
    };
    kitty: {
        body: string;
        eyes: number[][];
    };
    bunny: {
        body: string;
        eyes: number[][];
    };
    octopus: {
        label: string;
        body: string;
        eyes: number[][];
    };
    sprout: {
        label: string;
        body: string;
        eyes: number[][];
    };
    bloom: {
        label: string;
        body: string;
        eyes: number[][];
    };
    acorn: {
        body: string;
        eyes: number[][];
    };
    squircle: {
        label: string;
        body: string;
        eyes: number[][];
    };
    gumdrop: {
        body: string;
        eyes: number[][];
    };
    peanut: {
        body: string;
        eyes: number[][];
    };
    saucer: {
        body: string;
        eyes: number[][];
    };
    beacon: {
        body: string;
        eyes: number[][];
    };
    pebbles: {
        body: string;
        eyes: number[][];
    };
    plus: {
        body: string;
        eyes: number[][];
    };
    magnet: {
        body: string;
        eyes: number[][];
    };
    ring: {
        body: string;
        eyes: number[][];
    };
    gem: {
        body: string;
        eyes: number[][];
    };
};
export declare const SHAPE_ALIASES: Readonly<{
    zed: "bear";
    wave: "octopus";
    hex: "bloom";
    cushion: "squircle";
    dolphin: "whale";
    turtle: "acorn";
    crab: "octopus";
    puffer: "cloud";
    jelly: "octopus";
    starfish: "star";
    seahorse: "whale";
}>;
export declare const PICKER_SHAPES: string[];
export declare const PICKER_COLUMNS = 5;
export declare const DEFAULT_SHAPES: string[];
export declare const FALLBACK_SHAPE = "gumdrop";
export declare const MAIN_LOOK: Readonly<{
    shape: "whale";
    color: "deepseek";
}>;
export declare const CHARACTER_COLORS: string[];
export declare const DEFAULT_COLORS: string[];
export declare const isColor: (color: any) => boolean;
export declare const SHAPES: {};
export declare function fnv1a(text: any): number;
export declare function defaultColor(id: any): string;
export declare function defaultShape(id: any): string;
export declare const colorOf: (bot: any) => any;
export declare const resolveShape: (id: any) => any;
export declare function lookOf(bot: any): {
    shape: any;
    image: any;
    color: any;
};
export declare const hasShape: (id: any) => boolean;
export declare const shapeId: (id: any) => string;
export declare const shapeOf: (id: any) => any;
export declare function bodyOf(def: any, paint: any, flat?: boolean): any;
export declare const maskBox: (size: any) => string;
export declare const holes: (def: any, eyes: any) => string;
export declare const MASK_ID = "%MASK%";
export declare const nextMarkSerial: () => number;
export declare const markupCache: Map<any, any>;
export declare function characterMarkup(shape: any, color: any): any;
export declare const maskCache: Map<any, any>;
export declare function maskOf(shape: any): any;
export declare const shapeRevision: () => number;
export declare const bumpShapeRevision: () => void;
export declare const DEFAULT_MASK: any;
/** Standalone SVG for a built-in character with concrete hex fills (no CSS variables). */
export declare function characterStandaloneSvg(shape: any, color: any, { dark, size }?: {
    dark?: boolean | undefined;
    size?: number | undefined;
}): string;
