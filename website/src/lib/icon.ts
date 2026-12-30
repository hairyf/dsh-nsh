import icon from '../../../assets/icon.svg?raw'

export const markPath = icon.match(/<path [^>]*d="([^"]+)"/)![1]
