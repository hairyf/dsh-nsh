// Mirrors assets/icon.svg for client UI (keep in sync when updating the app icon).
export const appIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="224" fill="#000"/><path fill="#fff" fill-rule="evenodd" d="M256 152H536A360 360 0 0 1 536 872H256A64 64 0 0 1 192 808V216A64 64 0 0 1 256 152Z M484 292A67.882 67.882 0 0 0 388 388L476 476A50.912 50.912 0 0 1 476 548L388 636A67.882 67.882 0 0 0 484 732L656 560A67.882 67.882 0 0 0 656 464Z"/></svg>`;

export const appIconUri = "data:image/svg+xml," + encodeURIComponent(appIconSvg);
