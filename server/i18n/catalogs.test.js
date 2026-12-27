const { CATALOGS, LANGUAGES, DEFAULT_LANGUAGE } = require('./index');
const { getSourceTexts } = require('./sourceTexts');

const placeholders = (text) => (text.match(/\{+\w+\}+/g) || []).sort();

describe.each(LANGUAGES.map(({ code }) => code).filter((code) => code !== DEFAULT_LANGUAGE))('catalog "%s"', (code) => {
    const catalog = CATALOGS[code];

    test('translates every text of the app', () => {
        expect(getSourceTexts().filter((text) => !catalog[text])).toEqual([]);
    });

    test('has no texts the app no longer uses', () => {
        const used = new Set(getSourceTexts());
        expect(Object.keys(catalog).filter((text) => !used.has(text))).toEqual([]);
    });

    test('keeps the placeholders of each text', () => {
        const different = Object.entries(catalog).filter(([text, translation]) => (
            placeholders(text).join() !== placeholders(translation).join()
        ));
        expect(different).toEqual([]);
    });
});
