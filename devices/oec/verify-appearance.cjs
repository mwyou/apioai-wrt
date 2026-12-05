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
    await select.selectOption('pingfang');
    await page.reload();
    assert.equal(await select.inputValue(), 'pingfang');
    assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /^"PingFang SC"/);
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

async function verifyTextSettings(page) {
    const mode = page.getByLabel('外观模式'), previousMode = await mode.inputValue();
    const color = page.getByRole('textbox', {name: '十六进制字体颜色'}), weight = page.getByLabel('字体粗细');
    const reset = color.locator('..').getByRole('button', {name: '恢复默认'});
    const samples = ['body', '.ag-nav-group li a:not([aria-current])', '.ag-manager .ag-card-head h2',
        'label[for=ag-font-color]', '#ag-font', '.ag-manager .ag-note'];
    const actual = () => page.evaluate(selectors => selectors.map(s => {
        const css = getComputedStyle(document.querySelector(s));
        return [css.webkitTextFillColor, css.fontWeight];
    }), samples);
    const surfaces = () => page.evaluate(() => ['.ag-manager .ag-panel', '.ag-sidebar', '#ag-font',
        '#ag-font-color + input', '.ag-heading', '.ag-icon'].map(selector => {
        const el = document.querySelector(selector), s = getComputedStyle(el);
        return [s.color, s.backgroundColor, s.backgroundImage, s.borderTopColor, s.boxShadow, s.backdropFilter,
            el.matches('.ag-icon') ? s.webkitTextFillColor : null];
    }));
    await mode.selectOption('light');
    const original = await actual(), light = await color.inputValue();
    const lightSurfaces = await surfaces();
    await color.fill('91284d');
    assert.deepEqual(await surfaces(), lightSurfaces, 'A font colour change leaves the materials and icons intact');
    await weight.selectOption('bold');
    assert.ok((await actual()).every(([c, w]) => c === 'rgb(145, 40, 77)' && w === '700'));
    const icon = await page.locator('.ag-icon').first().evaluate(el => [getComputedStyle(el).fontFamily, getComputedStyle(el).fontWeight]);
    assert.match(icon[0], /OECIcons/);
    assert.equal(icon[1], '400');
    await mode.selectOption('dark');
    const dark = await color.inputValue();
    const darkSurfaces = await surfaces();
    await page.locator('#ag-font-color').fill('#bdeff4');
    assert.deepEqual(await surfaces(), darkSurfaces);
    await weight.selectOption('normal');
    await page.reload();
    assert.equal(await color.inputValue(), '#BDEFF4');
    assert.ok((await actual()).every(([c, w]) => c === 'rgb(189, 239, 244)' && w === '400'));
    await reset.click();
    assert.equal(await color.inputValue(), dark);
    await mode.selectOption('light');
    assert.equal(await color.inputValue(), '#91284D');
    await color.fill('oops');
    assert.equal(await color.getAttribute('aria-invalid'), 'true');
    await reset.click();
    await weight.selectOption('theme');
    assert.equal(await color.inputValue(), light);
    assert.deepEqual(await actual(), original);
    await mode.selectOption(previousMode);
}

async function verifyRefractionWidth(page, overview) {
    const settings = page.url();
    const width = page.getByRole('slider', {name: '折射宽度'});
    const strength = page.getByRole('slider', {name: '折射强度'});
    const relief = page.getByRole('slider', {name: '底面起伏'});
    const panel = page.locator('.ag-material-panel');
    const set = (control, value) => control.evaluate((el, n) => {
        el.value = n;
        el.dispatchEvent(new Event('input', {bubbles:true}));
    }, value);
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const pattern = await page.evaluate(() => {
        const c = document.createElement('canvas'); c.width = 640; c.height = 320;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#302846'; ctx.fillRect(0, 0, c.width, c.height);
        for (let x = 0; x < c.width; x += 13) { ctx.fillStyle = '#fef8ea'; ctx.fillRect(x, 0, 5, c.height); }
        for (let y = 0; y < c.height; y += 19) { ctx.fillStyle = '#7db5b8'; ctx.fillRect(0, y, c.width, 3); }
        return c.toDataURL();
    });
    async function sample(el) {
        await el.scrollIntoViewIfNeeded();
        await frames();
        const b = await el.boundingBox();
        const y = Math.round(b.y + b.height / 2);
        const clips = [{x: Math.round(b.x + 3), y: y - 3, width: 10, height: 6},
            {x: Math.round(b.x + b.width / 2) - 16, y: y - 10, width: 32, height: 20}];
        const images = await Promise.all(clips.map(clip => page.screenshot({clip})));
        return page.evaluate(async data => {
            const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
            return Promise.all(data.map(async encoded => {
                const img = new Image(); img.src = 'data:image/png;base64,' + encoded;
                await img.decode(); ctx.drawImage(img, 0, 0);
                return [...ctx.getImageData(0, 0, img.width, img.height).data];
            }));
        }, images.map(img => img.toString('base64')));
    }
    const delta = (a, b) => a.reduce((sum, c, i) => sum + Math.abs(c - b[i]), 0) / a.length;
    const drops = [], cards = [];
    const transparency = page.getByRole('slider', {name: '面板透明度'});
    const original = await transparency.inputValue();
    const mode = await page.getByLabel('外观模式').inputValue();
    await panel.getByRole('button', {name:'清透',exact:true}).click();
    await set(transparency, 100);
    for (const [w, s, r] of [[20, 0, 0], [20, 100, 0], [100, 100, 0], [100, 100, 100], [100, 300, 100]]) {
        await set(width, w); await set(strength, s); await set(relief, r);
        await page.addStyleTag({content: '.ag-drop-stage::before {background-image:url("' + pattern + '")!important}.ag-drop-label{visibility:hidden}'});
        await set(width, w);
        await page.waitForFunction(url => document.querySelector('.ag-drop-stage')?.dropSurface?.image?.src === url, pattern);
        drops.push(await sample(panel.locator('.ag-drop-demo')));
        await page.goto(overview);
        const card = page.locator('.ag-traffic');
        await card.locator('.ag-note').waitFor();
        await page.addStyleTag({content: 'body.ag-native::before {background:url("' + pattern + '") repeat !important}.ag-traffic>*{visibility:hidden!important}'});
        if (s) await page.waitForFunction(() => document.querySelector('.ag-traffic')?.style.getPropertyValue('--liquid-filter'));
        if (!s) {
            for (const mode of ['light', 'dark']) {
                await page.evaluate(mode => apioaiAppearance.set(mode, false), mode);
                const covered = (await sample(card))[1];
                await card.evaluate(el => { el.style.opacity = '0'; });
                const bare = (await sample(card))[1];
                await card.evaluate(el => { el.style.opacity = ''; });
                assert.deepEqual(covered, bare, '100% transparent clear glass transmits the wallpaper in ' + mode + ' mode');
            }
            await page.evaluate(() => apioaiAppearance.set('light', false));
        }
        cards.push(await sample(card));
        await page.goto(settings);
        assert.equal(await width.inputValue(), String(w));
        assert.equal(await strength.inputValue(), String(s));
        assert.equal(await relief.inputValue(), String(r));
    }
    for (const [name, [flat, narrow, full, uneven, strong]] of [['preview', drops], ['card', cards]]) {
        const edge = delta(flat[0], narrow[0]), centerNarrow = delta(flat[1], narrow[1]), centerFull = delta(flat[1], full[1]);
        const textured = delta(full[1], uneven[1]), amplified = delta(uneven[1], strong[1]);
        console.log('Refraction pixel differences', name, {edge, centerNarrow, centerFull, textured, amplified});
        assert.ok(edge > 2 && centerNarrow < 6 && centerFull > centerNarrow + 7, name + ' bends across its centre only at full width');
        assert.ok(textured > 4 && amplified > 4, name + ' renders the textured underside and strengths above 100%');
    }
    const slopes = await page.evaluate(() => {
        const lens = apioaiLiquidMaterial.refractionProfile(160, 80, 14), signs = new Set(), out = {};
        for (let y = 60; y < 100; y += 4) for (let x = 100; x < 220; x += 4) {
            lens.sample(x, y, 40, 0, 0, 1, out);
            if (Math.abs(out.x) > .1 && Math.abs(out.y) > .1) signs.add([Math.sign(out.x), Math.sign(out.y)].join(','));
        }
        return signs.size;
    });
    assert.equal(slopes, 4, 'The underside deflects in all four directions within the same interior patch');
    await panel.getByRole('button', {name: '恢复默认'}).click();
    assert.equal(await width.inputValue(), '20');
    assert.equal(await strength.inputValue(), '85');
    assert.equal(await relief.inputValue(), '0');
    await set(transparency, Number(original));
    await page.getByLabel('外观模式').selectOption(mode);
}

async function verifyReadingContrast(page) {
    const card = page.locator('.ag-traffic');
    await card.scrollIntoViewIfNeeded();
    const mask = await page.addStyleTag({content: 'body.ag-native::before { background: var(--probe-bg) !important } .ag-traffic > * { visibility:hidden !important }'});
    const box = await card.boundingBox();
    const clip = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), width: 2, height: 2 };
    const prefs = await page.evaluate(() => apioaiAppearance.get());
    try {
        for (const [theme, background] of [['light', '#000'], ['dark', '#fff']]) {
            await page.evaluate(([theme, background]) => {
                apioaiAppearance.set(theme, false);
                document.body.style.setProperty('--probe-bg', background);
            }, [theme, background]);
            const screenshot = (await page.screenshot({clip})).toString('base64');
            const ratio = await card.evaluate(async (el, data) => {
                const image = new Image();
                image.src = 'data:image/png;base64,' + data;
                await image.decode();
                const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
                function luminance() {
                    const [r,g,b] = [...ctx.getImageData(0, 0, 1, 1).data].map(v =>
                        v <= 10 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4);
                    return .2126 * r + .7152 * g + .0722 * b;
                }
                ctx.drawImage(image, 0, 0);
                const back = luminance();
                ctx.fillStyle = getComputedStyle(el.querySelector('.ag-note')).color;
                ctx.fillRect(0, 0, 1, 1);
                const ink = luminance();
                return (Math.max(ink, back) + .05) / (Math.min(ink, back) + .05);
            }, screenshot);
            assert.ok(ratio >= 4.5, theme + ' glass over ' + background + ': ' + ratio);
        }
    } finally {
        await mask.evaluate(el => el.remove());
        await page.evaluate(s => { document.body.style.removeProperty('--probe-bg'); apioaiAppearance.set(s.mode, s.solid); }, prefs);
    }
}

async function verifyScrolledGlass(page) {
    const card = page.locator('.ag-manager .ag-panel').filter({has: page.locator('#ag-look')});
    await card.waitFor();
    const geometry = await card.evaluate(el => {
        const scroll = el.closest('.ag-content-scroll'), top = scroll.getBoundingClientRect().top;
        scroll.scrollTop += el.getBoundingClientRect().top - top + 150;
        const rect = el.getBoundingClientRect();
        if (rect.top >= top || rect.bottom <= top + 80) throw Error('Expected a partially clipped settings card');
        const x = Math.round(rect.left + rect.width * .46);
        const y = Math.ceil(top + 50);
        return {x, y, header: {x: x - 60, y: 0, width: 120, height: Math.floor(top)},
            edge: {x: Math.floor(rect.left) - 2, y: y - 8, width: 8, height: 16}};
    });
    const shot = clip => page.screenshot({clip});
    async function unchanged(before, clip, tolerance = 2) {
        const after = await shot(clip);
        if (before.equals(after)) return true;
        return page.evaluate(async ({shots,tolerance}) => {
            const pixels = await Promise.all(shots.map(async data => {
                const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
                const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
                const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
                return ctx.getImageData(0, 0, image.width, image.height).data;
            }));
            // Compositing on a fractional device pixel can round a channel on the unchanged edge.
            return pixels[0].every((channel, i) => Math.abs(channel - pixels[1][i]) <= tolerance);
        }, {shots: [before,after].map(img => img.toString('base64')), tolerance});
    }
    await page.mouse.move(geometry.x, geometry.y);
    const header = await shot(geometry.header), edge = await shot(geometry.edge);
    await page.mouse.down();
    try {
        assert.equal(await card.getAttribute('data-water-contact'), null, 'Pressing a card keeps its original material');
        assert.ok(await unchanged(edge, geometry.edge), 'The far edge stays unchanged during a click');
        assert.ok(await unchanged(header, geometry.header), 'A clipped card stays below the header on press');
    } finally { await page.mouse.up(); }
    assert.ok(await unchanged(edge, geometry.edge), 'Releasing a click leaves the edge intact');

    await page.mouse.down();
    try {
        await page.mouse.move(geometry.x + 18, geometry.y - 12, {steps:4});
        await page.waitForFunction(() => document.querySelector('.ag-manager .ag-panel:has(#ag-look)[data-water-contact]'));
        assert.ok(await unchanged(header, geometry.header), 'Dragging the glass must respect the scrollport clip');
        assert.ok(await unchanged(edge, geometry.edge, 4), 'A local drag preserves the far edge of the card');
    } finally { await page.mouse.up(); }
    assert.ok(await unchanged(header, geometry.header), 'The glass recoil must stay inside its scrollport');
    await page.waitForFunction(() => !document.querySelector('[data-water-contact]'));
}

async function verifyGlassLayers(page) {
    const settings = page.url(), edit = page.getByLabel('调整图层');
    const slider = (label, value) => page.getByRole('slider', {name:label, exact:true}).evaluate((el, v) => {
        el.value = v; el.dispatchEvent(new Event('input', {bubbles:true}));
    }, value);
    const panel = page.locator('.ag-material-panel');
    const strengths = [['frame',35], ['navigation',75], ['navButtons',110], ['controls',130], ['dialogs',180], ['cards',165]];
    const blur = page.getByRole('slider', {name:'磨砂半径'});
    await edit.selectOption('navigation');
    await panel.getByRole('button', {name:'磨砂',exact:true}).click();
    await slider('磨砂半径', 12);
    await edit.selectOption('frame');
    assert.equal(await blur.inputValue(), '6', 'The base inherits half the surrounding frost');
    await slider('磨砂半径', 3);
    await edit.selectOption('navigation');
    await slider('磨砂半径', 8);
    await edit.selectOption('frame');
    assert.equal(await blur.inputValue(), '3', 'An explicit base finish can be tuned independently');
    await panel.getByRole('button', {name:'恢复本层默认'}).click();
    assert.equal(await blur.inputValue(), '4', 'Reset restores the inherited radius');
    for (const [layer, strength] of strengths) {
        await edit.selectOption(layer);
        await slider('折射强度', strength);
        if (layer === 'navButtons') {
            await panel.getByRole('button', {name:'磨砂',exact:true}).click();
            await slider('磨砂半径', 9);
            await page.waitForFunction(() => ['#ag-nav a','#ag-toggle-look'].every(selector => {
                const el = document.querySelector(selector);
                return el?.dataset.waterLayer === 'navButtons' && getComputedStyle(el).backdropFilter.includes('blur(9px)');
            }));
        }
    }
    await slider('折射宽度', 100);
    await slider('本层透明度', 99);
    await panel.getByRole('button', {name:'磨砂',exact:true}).click();
    await slider('磨砂半径', 17);
    await page.reload();
    assert.equal(await edit.inputValue(), 'cards');
    assert.equal(await page.getByRole('slider', {name:'折射强度'}).inputValue(), '165');
    await page.goto(settings.replace(/system\/apioai\/?$/, 'status/nftables'));
    const chain = page.locator('.nft-chain.cbi-section').first();
    await chain.waitFor();
    await chain.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('.nft-chain')?.style.getPropertyValue('--liquid-filter'));
    assert.deepEqual(await chain.evaluate(el => {
        const s = getComputedStyle(el), h = document.querySelector('.ag-window-rim');
        return [el.dataset.waterLayer, s.backdropFilter.includes('blur(17px)'), el.style.getPropertyValue('--layer-fill'),
            h.dataset.waterLayer, getComputedStyle(h).backdropFilter.includes('blur(17px)'), el.querySelectorAll('[data-water-native]').length];
    }), ['cards', true, '1%', 'navigation', false, 0]);
    await page.goto(settings);
    for (const [layer, strength] of strengths.reverse()) {
        await edit.selectOption(layer);
        assert.equal(await page.getByRole('slider', {name:'折射强度'}).inputValue(), String(strength));
        await panel.getByRole('button', {name:'恢复本层默认'}).click();
        assert.equal(await page.getByRole('slider', {name:'折射强度'}).inputValue(), layer === 'frame' ? '0' : '85');
        if (layer === 'navButtons')
            assert.equal(await page.getByRole('slider', {name:'磨砂半径'}).inputValue(), '12');
    }
    await edit.selectOption('all');
}

module.exports = { verifyPeriodDrag, verifyFont, verifyBaseColors, verifyReadingContrast, verifyTextSettings, verifyRefractionWidth, verifyScrolledGlass, verifyGlassLayers };
