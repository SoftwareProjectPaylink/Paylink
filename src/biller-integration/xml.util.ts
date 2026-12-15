// Small XML helpers shared by the AquaCo adapter (and any future XML biller).
// We do not use an XML library: AquaCo's messages are tiny and fixed.

// Returns the text inside <tag>...</tag>, or undefined if the tag is missing.
// Example: getTag('<A><B>hi</B></A>', 'B') -> 'hi'
export function getTag(xml: string, tag: string): string | undefined {
    const match = new RegExp('<' + tag + '>([^<]*)</' + tag + '>').exec(xml);
    return match ? match[1].trim() : undefined;
}

// Makes a value safe to put between XML tags.
// Without this, a value like "a<b" or "x&y" would break the message.
// "&" must be replaced first, otherwise we would escape our own escapes.
export function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}