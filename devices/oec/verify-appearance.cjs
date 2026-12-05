'use strict';
const assert = require('node:assert/strict');

async function verifyPeriodDrag(page) {
    const rail = page.locator('.ag-periods[data-liquid-periods]');
    await rail.locator('button').first().click();
    const buttons = await rail.locator('button').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }));
    const center = () => rail.evaluate(el => {
        const pill = getComputedStyle(el, '::before');
        return el.getBoundingClientRect().left + el.clientLeft + new DOMMatrix(pill.transform).m41 + parseFloat(pill.width) / 2;
    });
    const selected = () => rail.locator('[aria-pressed=true]').getAttribute('data-hours');
    const y = buttons[0].y;
    await page.mouse.move(buttons[0].x, y);
    await page.mouse.down();
    const intermediate = (buttons[1].x + buttons[2].x) / 2;
    for (const [x, offset, expected] of [[intermediate, 0, intermediate], [intermediate, -70, intermediate],
        [intermediate + 9, -70, intermediate + 9], [intermediate + 9, 6, intermediate + 9],
        [buttons[3].x + 90, 66, buttons[3].x], [buttons[2].x, 66, buttons[2].x]]) {
        await page.mouse.move(x, y + offset, { steps: 3 });
        assert.ok(Math.abs(await center() - expected) <= 2, 'The glass thumb follows horizontal movement above and below its track');
        assert.equal(await selected(), '0', 'Only release commits a history request');
        assert.equal(await rail.locator('[data-water-contact]').count(), 0);
    }
    await page.mouse.up();
    assert.equal(await selected(), '6');
    await page.mouse.move(buttons[2].x, y);
    await page.mouse.down();
    await page.mouse.move(buttons[0].x - 45, y - 36, { steps: 3 });
    assert.ok(Math.abs(await center() - buttons[0].x) <= 2);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await selected(), '6');
    await rail.locator('button').nth(1).focus();
    await page.keyboard.press('Space');
    assert.equal(await selected(), '1');
    await rail.locator('button').first().click();
    assert.equal(await selected(), '0');
}

async function verifyFont(page) {
    const select = page.getByLabel('界面字体');
    await select.selectOption('serif');
    await page.reload();
    assert.equal(await select.inputValue(), 'serif');
    assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /ui-serif/);
    const url = await page.locator('link[href*="/icons.css"]').evaluate(el => new URL('icons.woff2', el.href).href);
    const fixture = await page.request.get(url);
    assert.ok(fixture.ok());
    const input = page.getByLabel('字体文件');
    await input.setInputFiles({ name: 'sample.woff2', mimeType: 'font/woff2', buffer: await fixture.body() });
    await page.waitForFunction(() => document.querySelector('#ag-font')?.value === 'file');
    await page.reload();
    await page.waitForFunction(() => [...document.fonts].some(f => f.family === 'ApioaiUserFont' && f.status === 'loaded'));
    assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /ApioaiUserFont/);
    assert.match(await page.locator('.ag-icon').first().evaluate(el => getComputedStyle(el).fontFamily), /OECIcons/);
    await input.setInputFiles({ name: 'broken.ttf', mimeType: 'font/ttf', buffer: Buffer.from('invalid') });
    await page.getByRole('status').filter({ hasText: '无法读取字体' }).waitFor();
    assert.equal(await select.inputValue(), 'file');
    await select.selectOption('default');
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-user-font'));
}

async function verifyBaseColors(page) {
    const mode = page.locator('#ag-look'), base = page.getByRole('textbox', {name: '十六进制基底色'});
    const accent = page.getByRole('textbox', {name: '十六进制强调色'});
    const panel = page.locator('.ag-manager .ag-panel').first();
    await mode.selectOption('light');
    const originalBase = await base.inputValue(), originalAccent = await accent.inputValue();
    await base.fill('#d0e6ce');
    assert.equal(await panel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(208, 230, 206)');
    const shadow = await panel.evaluate(el => getComputedStyle(el).boxShadow);
    assert.equal(await accent.inputValue(), originalAccent);
    await accent.fill('#983456');
    assert.equal(await panel.evaluate(el => getComputedStyle(el).boxShadow), shadow);
    await mode.selectOption('dark');
    assert.equal(await base.inputValue(), '#303943');
    await base.fill('#172329');
    await page.reload();
    assert.equal(await base.inputValue(), '#172329');
    assert.equal(await panel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(23, 35, 41)');
    await mode.selectOption('light');
    assert.equal(await base.inputValue(), '#D0E6CE');
    assert.equal(await accent.inputValue(), '#983456');
    await base.locator('..').getByRole('button', {name: '恢复默认'}).click();
    assert.equal(await base.inputValue(), originalBase);
    assert.equal(await accent.inputValue(), '#983456');
    await accent.locator('..').getByRole('button', {name: '恢复默认'}).click();
    assert.equal(await accent.inputValue(), originalAccent);
}

module.exports = { verifyPeriodDrag, verifyFont, verifyBaseColors };
