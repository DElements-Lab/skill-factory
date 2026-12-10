// Words of a text: runs of characters between whitespace.
export const words = (text) => text.split(/\s+/).filter(Boolean).length;
