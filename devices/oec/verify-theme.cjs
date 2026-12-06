'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const { chromium } = require('playwright-core');
const { verifyPeriodDrag, verifyFont, verifyBaseColors, verifyReadingContrast, verifyTextSettings, verifyRefractionWidth, verifyScrolledGlass, verifyGlassLayers } = require('./verify-appearance.cjs');
const base = 'http://127.0.0.1:8081/cgi-bin/luci/';

async function verifyInterfaceColumns(dashboard, dhcpEnabled, stacked = false) {
    const card = dashboard.locator('.ag-ports');
    const wan = card.getByRole('region', { name: 'WAN', exact: true });
    const carrier = wan.locator('.ag-carrier').filter({ hasText: dhcpEnabled ? /^中国移动$/ : /^Test home ISP$/ });
    await carrier.waitFor();
    assert.equal(await carrier.getAttribute('data-carrier'), dhcpEnabled ? 'mobile' : 'other');
    const lan = card.getByRole('region', { name: 'LAN', exact: true });
    await lan.locator('.ag-interface-facts').getByText(dhcpEnabled ? '已启用' : '已关闭', { exact: true }).waitFor();
    const columns = await card.locator('.ag-interface-group').evaluateAll(groups => groups.map(group => {
        const head = group.querySelector('.ag-interface-head');
        const title = head.querySelector('h3').getBoundingClientRect();
        const headingIconSize = parseFloat(getComputedStyle(head.querySelector('.ag-icon')).fontSize);
        const rows = [...group.querySelectorAll('.ag-iface-row')];
        const bounds = group.getBoundingClientRect();
        return {
            name: group.getAttribute('aria-label'),
            left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom,
            rule: head.getBoundingClientRect().bottom,
            titleCenter: (title.top + title.bottom) / 2,
            body: group.querySelector('.ag-interface-list').getBoundingClientRect().top,
            styled: getComputedStyle(head).borderBottomWidth === '1px' && rows.every(row => {
                const tile = row.querySelector('.ag-tile');
                const glyph = tile?.querySelector('.ag-icon');
                return glyph?.getBoundingClientRect().width > 0 && getComputedStyle(glyph, '::before').content !== 'none' &&
                    headingIconSize > tile.getBoundingClientRect().width &&
                    getComputedStyle(row).borderBottomWidth === '0px';
            })
        };
    }));
    assert.deepEqual(columns.map(column => column.name), ['WAN', 'LAN', '其他服务口']);
    for (const [index, column] of columns.entries()) {
        assert.ok(column.styled);
        assert.ok(Math.abs(column.body - column.rule) <= 1);
        if (stacked) {
            assert.ok(Math.abs(column.left - columns[0].left) <= 1 && Math.abs(column.right - columns[0].right) <= 1);
            assert.ok(!index || column.top >= columns[index - 1].bottom);
        } else {
            assert.ok(Math.abs(column.rule - columns[0].rule) <= 1 && Math.abs(column.titleCenter - columns[0].titleCenter) <= 1);
        }
    }
    return card;
}

async function verifyBypassOverview(dashboard, mode, address, shots) {
    assert.ok(['dhcp', 'static'].includes(mode));
    const hero = dashboard.locator('.ag-hero-facts');
    await hero.getByText(mode === 'dhcp' ? '旁路由 · DHCP' : '旁路由 · 固定 IP', { exact: true }).waitFor();
    await hero.getByText(address, { exact: true }).waitFor();
    const card = await verifyInterfaceColumns(dashboard, false);
    const wan = card.getByRole('region', { name: 'WAN', exact: true });
    const dns = mode === 'dhcp' ? '10.46.0.1' : '10.46.0.1 · 10.46.0.53';
    assert.deepEqual(await wan.locator('.ag-interface-facts dt').allTextContents(), ['出口运营商', '上游网关', 'DNS']);
    assert.deepEqual(await wan.locator('.ag-interface-facts dd').allTextContents(), ['Test home ISP', '10.46.0.1', dns]);
    const link = wan.getByRole('button').first();
    await link.getByText('有线旁路上联', { exact: true }).waitFor();
    assert.equal(await link.locator('.ag-state').textContent(), '在线');
    assert.equal(await link.locator('.i-ethernet').count(), 1);
    for (const title of ['USB WAN', 'WAN6']) {
        const unused = wan.getByRole('button', { name: new RegExp(title) });
        assert.equal(await unused.locator('.ag-state').textContent(), '未启用');
    }
    if (shots) await card.screenshot({ path: path.join(shots, 'overview-bypass-' + mode + '.png') });
    await dashboard.page().setViewportSize({ width: 390, height: 844 });
    await verifyInterfaceColumns(dashboard, false, true);
    if (shots) await card.screenshot({ path: path.join(shots, 'overview-bypass-' + mode + '-mobile.png') });
    await link.click();
    const detail = dashboard.page().locator('#modal_overlay .ag-port-dialog');
    await detail.getByText(address, { exact: true }).waitFor();
    await detail.getByText(mode === 'dhcp' ? 'DHCP 客户端' : '静态地址', { exact: true }).waitFor();
    console.log('Verified LuCI bypass overview (' + mode + '), management IP ' + address + ', gateway 10.46.0.1 and DNS ' + dns);
}

async function verifyTraffic(page) {
    const card = page.locator('#ag-dashboard .ag-traffic');
    const live = card.getByRole('button', { name: '实时', exact: true });
    assert.equal(await live.getAttribute('aria-pressed'), 'true');
    await card.getByText('当前下载', { exact: true }).waitFor();
    await card.getByText('usb0 · 每 3 秒更新', { exact: true }).waitFor();
    const picker = card.getByRole('combobox', { name: '流量接口' });
    await picker.selectOption('br-lan');
    await page.reload();
    await card.getByText('当前接收 RX', { exact: true }).waitFor();
    assert.equal(await picker.inputValue(), 'br-lan');
    await card.getByText('br-lan · 每 3 秒更新', { exact: true }).waitFor();
    for (const hours of [1, 6, 24]) {
        await card.getByRole('button', { name: hours + ' 小时', exact: true }).click();
        await card.getByText('平均发送 TX', { exact: true }).waitFor();
        await card.getByText(/br-lan · 已采样/).waitFor();
    }
    await picker.selectOption('');
    await live.click();
    async function kernelBytes() {
        const {stdout} = await execFile('ip', ['-j', '-s', 'link', 'show']);
        return Object.fromEntries(JSON.parse(stdout).filter(d => ['usb0','eth0','br-lan'].includes(d.ifname)).map(d => {
            const stats = d.stats64 || d.stats;
            return [d.ifname, [stats.rx.bytes, stats.tx.bytes]];
        }));
    }
    const readRates = (phase) => {
        const [rx, tx] = [...document.querySelectorAll('.ag-traffic .ag-rates strong')].map(el => Number(el.textContent));
        if (phase === 'idle') return Number.isFinite(rx) && rx < 1 && { rx, tx };
        return (phase === 'LAN' ? tx >= 3 && tx > rx * 3 : rx >= 3 && rx > tx * 3) && { rx, tx };
    };
    const before = await kernelBytes();
    const [samples] = await Promise.all([
        (async () => {
            const wan = await (await page.waitForFunction(readRates, 'WAN')).jsonValue();
            if (process.env.OEC_UI_SHOTS)
                await card.screenshot({ path: path.join(process.env.OEC_UI_SHOTS, 'traffic-live.png') });
            await picker.selectOption('eth0');
            const lan = await (await page.waitForFunction(readRates, 'LAN')).jsonValue();
            await picker.selectOption('br-lan');
            await card.getByText('br-lan · 每 3 秒更新', { exact:true }).waitFor();
            // Flow offload can bypass the bridge master. Match its own
            // kernel samples; the two physical ports above measure wire traffic.
            const bridge = await page.evaluate(async () => {
                const shown = [...document.querySelectorAll('.ag-traffic .ag-rates strong')].map(el => +el.textContent);
                const rpc = await L.require('rpc');
                const get = rpc.declare({object:'luci', method:'getRealtimeStats', params:['mode','device'], expect:{result:[]}});
                const rows = (await get('interface','br-lan')).slice(-10);
                const matched = rows.some((r,i) => {
                    if (!i) return false;
                    const prev = rows[i-1], dt = r[0]-prev[0];
                    return dt > 0 && dt <= 2 && [1,3].every((field,j) =>
                        Math.abs((r[field]-prev[field])*8/dt/1e6 - shown[j]) <= .0051);
                });
                return {shown, matched};
            });
            assert.ok(bridge.matched, 'Displayed bridge rates match the bridge collector');
            return {wan, lan, bridge:bridge.shown};
        })(),
        execFile('ip', ['netns', 'exec', 'client', 'curl', '-4fsS', '--noproxy', '*', '--max-time', '60', '--limit-rate', '1M',
            '--output', '/dev/null', process.env.OEC_TEST_DOWNLOAD])
    ]);
    const after = await kernelBytes();
    const bytes = Object.fromEntries(Object.entries(after).map(([name,pair]) =>
        [name, pair.map((n,i) => n-before[name][i])]));
    console.log('Client download, interface deltas [RX bytes, TX bytes]', JSON.stringify(bytes), 'dashboard Mbps', samples);
    assert.ok(bytes.usb0[0] >= 32*1024*1024 && bytes.eth0[1] >= 32*1024*1024);
    await picker.selectOption('');
    const idle = await page.waitForFunction(readRates, 'idle');
    console.log('Upstream after download (Mbps)', await idle.jsonValue());
    const original = page.viewportSize();
    for (const width of [320, 390, original.width]) {
        await page.setViewportSize({ width, height: original.height });
        assert.ok(await card.evaluate(el => {
            const box = el.getBoundingClientRect(), controls = [...el.querySelectorAll('select, .ag-periods button')];
            const plot = el.querySelector('canvas').getBoundingClientRect();
            const note = el.querySelector('.ag-note').getBoundingClientRect();
            const fits = innerWidth > 720 ? plot.height >= 128 : plot.height >= 128 && plot.height <= 195;
            return fits && box.bottom - note.bottom <= 30 && controls.length === 5 && controls.every(b => {
                const r = b.getBoundingClientRect();
                return r.width > 0 && r.left >= box.left && r.right <= box.right + 1;
            });
        }));
    }
    for (const hours of [1, 6, 24]) {
        const period = card.getByRole('button', { name: hours + ' 小时', exact: true });
        await period.click();
        assert.equal(await period.getAttribute('aria-pressed'), 'true');
        await card.getByText('平均下载', { exact: true }).waitFor();
        await card.getByText(/已采样/).waitFor();
    }
    await live.click();
    await card.getByText('当前上传', { exact: true }).waitFor();
}

async function verifyLiquidGlass(page) {
    const main = page.locator('#maincontent');
    for (const factor of [1.25, 1.5]) {
        await main.evaluate((el, zoom) => el.style.zoom = zoom, factor);
        try {
            assert.ok(await main.evaluate(async el => {
                await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
                const base = el.querySelector('.ag-frame-glass').getBoundingClientRect();
                const opening = el.querySelector('#ag-page-content').getBoundingClientRect();
                return ['left','top','right','bottom'].every(side => Math.abs(base[side] - opening[side]) < .5);
            }), 'The base and the rounded opening coincide at ' + factor + '× zoom');
        } finally { await main.evaluate(el => el.style.removeProperty('zoom')); }
    }
    const selectors = ['.ag-hero', '.ag-traffic', '.ag-ports'];
    const points = await page.evaluate(selectors => selectors.map(selector => {
        const b = document.querySelector(selector).getBoundingClientRect();
        return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), width: 4, height: 4 };
    }), selectors);
    const mask = await page.addStyleTag({ content:
        'body.ag-native::before{background:var(--test-bg)!important}.ag-hero>*,.ag-overview-grid>.ag-panel>*{visibility:hidden!important}' });
    async function samples(color) {
        await page.evaluate(color => document.body.style.setProperty('--test-bg', color), color);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        return Promise.all(points.map(clip => page.screenshot({ clip })));
    }
    try {
        for (const solid of [false, true]) {
            await page.evaluate(s => apioaiAppearance.set('light', s), solid);
            const a = await samples('#849aac'), b = await samples('#d7e4c8');
            assert.deepEqual(a.map((sample, i) => sample.equals(b[i])), Array(3).fill(solid));
        }
    } finally {
        await mask.evaluate(el => el.remove());
        await page.evaluate(() => { document.body.style.removeProperty('--test-bg'); apioaiAppearance.set('auto', false); });
    }
    for (const route of ['system/startup', 'services/dockerman/overview']) {
        await page.goto(base + 'admin/' + route);
        const tabs = page.locator('#ag-tabs');
        await tabs.locator(':is(a, button):visible').first().waitFor();
        for (const width of [1320, 320]) {
            await page.setViewportSize({ width, height: 820 });
            assert.ok(await tabs.evaluate(el => {
                const rail = el.getBoundingClientRect();
                return el.scrollHeight <= el.clientHeight + 1 && [...el.children].filter(b => b.offsetWidth).every(b => {
                    const label = document.createRange();
                    label.selectNodeContents(b);
                    const text = label.getBoundingClientRect();
                    return text.top >= rail.top && text.bottom <= rail.bottom &&
                        Math.abs((text.top + text.bottom - rail.top - rail.bottom) / 2) < 3;
                });
            }));
        }
    }
    await page.setViewportSize({ width: 1320, height: 820 });
}

async function verifyPanelHeader(page) {
    const panel = page.locator('.ag-main > .ag-heading');
    assert.ok(await panel.evaluate(el => {
        const content = el.nextElementSibling;
        if (content?.id !== 'ag-page-content') return false;
        const before = el.getBoundingClientRect(), original = content.scrollTop;
        content.scrollTop = original === 0 ? 100 : 0;
        const moved = content.scrollTop !== original;
        const after = el.getBoundingClientRect();
        content.scrollTop = original;
        const fade = getComputedStyle(el, '::before');
        const gutter = getComputedStyle(content);
        const railHeight = matchMedia('(max-width: 720px)').matches
            ? parseFloat(getComputedStyle(el).gridTemplateRows.split(' ')[1]) + parseFloat(getComputedStyle(el).rowGap) : 0;
        const windowRim = el.parentElement.querySelector('.ag-window-rim');
        const gap = content.getBoundingClientRect().top - after.bottom;
        const frame = el.parentElement.getBoundingClientRect(), opening = content.getBoundingClientRect();
        const inset = opening.left - frame.left;
        if (inset < 9 || Math.abs(frame.right - opening.right - inset) > 1 ||
            Math.abs(frame.bottom - opening.bottom - inset) > 1 || parseFloat(gutter.borderTopLeftRadius) < 10) return false;
        if (windowRim) {
            const base = el.parentElement.querySelector('.ag-frame-glass').getBoundingClientRect();
            const opening = content.getBoundingClientRect();
            if (getComputedStyle(el).backdropFilter !== 'none' || !getComputedStyle(windowRim).maskImage.includes('image/svg+xml') ||
                parseFloat(gutter.borderTopLeftRadius) < 10 || Math.abs(base.top - opening.top) > 1 ||
                Math.abs(base.right - opening.right) > 1 || Math.abs(base.bottom - opening.bottom) > 1) return false;
        }
        return moved && after.top === before.top && fade.content === 'none' && fade.maskImage === 'none' &&
            after.bottom <= content.getBoundingClientRect().top && after.height - railHeight >= 50 && after.height - railHeight <= 70 &&
            parseFloat(getComputedStyle(el).paddingBlockStart) >= 9 &&
            getComputedStyle(el.parentElement).overflow === 'clip' &&
            parseFloat(gutter.paddingInlineStart) >= 6 && gap >= 8;
    }), 'Overview has a compact header above the independent scrolling region');
}

async function verifyWaterSettings(page) {
    const panel = page.locator('.ag-material-panel'), sample = panel.locator('.ag-drop-demo');
    await panel.getByRole('button', {name:'磨砂', exact:true}).click();
    await panel.getByRole('button', {name:'圆形', exact:true}).click();
    await panel.getByRole('slider', {name:'折射强度'}).focus();
    await page.keyboard.press('Home');
    await page.reload();
    await sample.waitFor();
    assert.equal(await sample.getAttribute('data-shape'), 'circle');
    assert.equal(await panel.getByRole('button', {name:'磨砂', exact:true}).getAttribute('aria-pressed'), 'true');
    assert.equal(await panel.getByRole('slider', {name:'折射强度'}).inputValue(), '0');
    assert.equal(await sample.evaluate(el => el.style.getPropertyValue('--liquid-filter')), '');
    await panel.getByRole('button', {name:'恢复默认'}).click();
    await page.waitForFunction(() => document.querySelector('.ag-drop-demo')?.style.getPropertyValue('--liquid-filter'));
    const separation = panel.getByRole('slider', {name:'水滴间距'});
    await panel.locator('.ag-drop-stage[data-fusion=ready]').waitFor();
    const surfaceCount = () => panel.locator('.ag-drop-surface').evaluate(el => {
        const row = el.getContext('2d').getImageData(0, Math.floor(el.height / 2), el.width, 1).data;
        let count = 0, inside = false;
        for (let i = 3; i < row.length; i += 4) {
            if (!inside && row[i] > 200) count++;
            inside = row[i] > 200;
        }
        return count;
    });
    await separation.focus();
    await page.keyboard.press('End');
    assert.equal(await surfaceCount(), 2);
    await panel.getByRole('button', {name:'恢复默认'}).click();
    assert.equal(await surfaceCount(), 1);
    await sample.scrollIntoViewIfNeeded();
    const rect = await sample.boundingBox();
    const near = { x: Math.floor(rect.x - 9), y: Math.floor(rect.y + rect.height / 2 - 9), width: 22, height: 18 };
    const far = { ...near, x: Math.floor(rect.x + rect.width * .70) };
    const original = await Promise.all([near, far].map(clip => page.screenshot({ clip })));
    const x = rect.x + 4, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 28, y - 8, { steps: 6 });
    await page.waitForFunction(() => document.querySelector('.ag-drop-demo[data-water-contact]'));
    const deformed = await Promise.all([near, far].map(clip => page.screenshot({ clip })));
    assert.ok(!original[0].equals(deformed[0]) && original[1].equals(deformed[1]), 'Only the touched edge deforms');
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('[data-water-contact]'));
    assert.ok(original[0].equals(await page.screenshot({ clip: near })), 'The original rim returns after release');
    await sample.focus();
    await page.keyboard.down('Space');
    assert.ok(await sample.evaluate(el => el.hasAttribute('data-water-contact')));
    await page.keyboard.up('Space');
    await page.waitForFunction(() => !document.querySelector('.ag-drop-demo')?.hasAttribute('data-water-contact'));
}

async function verifyDesigns(page, browser, shots) {
    const overview = base + 'admin/status/overview';
    const settings = base + 'admin/system/apioai';
    const designs = [
        ['apioai-liquid-glass', 'Liquid Glass'], ['apioai-glassmorphism', 'Glassmorphism'],
        ['apioai-wrt-ui', '梦幻'], ['apioai-neumorphism', 'Neumorphism']
    ];
    for (const [id, name] of designs) {
        await page.goto(settings);
        await page.locator('#ag-look').waitFor();
        const key = id === 'apioai-wrt-ui' ? 'dream' : id.slice(7);
        const tile = page.locator('.ag-style-item[data-style="' + key + '"]');
        if (key !== 'neumorphism') {
            if (key === 'liquid-glass') {
                assert.equal(await page.getByRole('button', { name: '下载', exact: true }).count(), 3);
                if (shots) await page.screenshot({path: path.join(shots, 'theme-manager.png')});
            }
            await tile.getByRole('button', { name: '下载', exact: true }).click();
            await tile.getByText('已安装', {exact: true}).waitFor();
        }
        await tile.getByRole('button', { name: '启用', exact: true }).click();
        await page.waitForFunction(id => document.documentElement.dataset.design === id, id);
        await page.getByRole('heading', { name, exact: true, level: 2 }).waitFor();
        assert.equal(await tile.getAttribute('aria-current'), 'true');
        if (key === 'liquid-glass') {
            assert.equal(await page.locator('#ag-backdrop').inputValue(), 'alpine');
            await page.waitForFunction(() => document.querySelector('.ag-drop-stage')?.dropSurface?.image?.naturalWidth > 1200);
            await verifyWaterSettings(page);
            await verifyRefractionWidth(page, overview);
            await verifyScrolledGlass(page);
            await verifyGlassLayers(page);
        }
        if (key === 'dream') {
            const login = await browser.newPage();
            try {
                await login.goto(overview);
                assert.ok(await login.locator('.ag-login').evaluate(async () => {
                    const url = getComputedStyle(document.body, '::before').backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
                    if (!url || !new URL(url).pathname.endsWith('/apioai-wrt-ui/login-background.png')) return false;
                    const image = new Image();
                    image.src = url;
                    await image.decode();
                    return image.naturalWidth > 0;
                }), 'Optional Dream still uses the firmware wallpaper on its first login');
            } finally { await login.close(); }
        }
        const hasTexture = ['apioai-liquid-glass', 'apioai-glassmorphism'].includes(id);
        await verifyFont(page);
        await verifyTextSettings(page);
        if (key === 'neumorphism') await verifyBaseColors(page);
        assert.equal(await page.locator('#ag-backdrop option[value=optical]').count(), Number(hasTexture));
        const transparency = page.getByRole('slider', { name: '面板透明度' });
        const initialTransparency = await transparency.inputValue();
        await transparency.focus();
        await page.keyboard.press('End');
        assert.equal(await transparency.inputValue(), '100');
        const file = page.getByLabel('壁纸图片');
        if (key === 'neumorphism') {
            assert.equal(await file.count(), 0);
            assert.equal(await page.locator('.ag-wallpaper-library').count(), 0);
            assert.equal(await page.locator('html').getAttribute('data-backdrop'), null);
        } else {
            const tile = page.locator('.ag-wallpaper-tile').filter({hasText: 'wallpaper.png'});
            if (key === 'liquid-glass') {
                await page.waitForFunction(() => document.querySelector('.ag-wallpaper-tile:not(:disabled)'));
                await file.setInputFiles({name: 'wallpaper.png', mimeType: 'image/png', buffer: await page.locator('.ag-mark').first().screenshot()});
            }
            // Glassmorphism and Dream must find the very same image without uploading it again.
            const id = await tile.getAttribute('data-wallpaper-id');
            const [saved] = await Promise.all([
                page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/apioai-wallpapers/change')),
                tile.click()
            ]);
            assert.ok(saved.ok());
            assert.equal((await saved.json()).selected[key], id);
            await page.reload();
            await page.waitForFunction(id => {
                const src = getComputedStyle(document.body, '::before').backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
                if (!src || window.apioaiAppearance?.get().sharedChoice !== id) return false;
                const file = new URL(src, location.href);
                // The page shell loads the public image. The signed-in gallery can switch to its authenticated URL.
                return file.origin === location.origin && file.searchParams.get('id') === id &&
                    (file.pathname.endsWith('/apioai-wallpaper') || file.pathname.endsWith('/admin/apioai-wallpapers/image'));
            }, id);
            assert.equal(await transparency.inputValue(), '100');
            const phone = await browser.newPage({viewport:{width:390,height:844}});
            try {
                await phone.goto(overview);
                await phone.locator('.ag-login').waitFor();
                const bg = await phone.locator('body').evaluate(el => getComputedStyle(el, '::before').backgroundImage);
                assert.ok(bg.includes('apioai-wallpaper?id=' + id), 'A fresh signed-out phone receives the selected login wallpaper');
                const src = bg.match(/url\("([^"]+)"\)/)[1];
                const response = await phone.request.get(src);
                assert.ok(response.ok()); assert.match(response.headers()['content-type'], /image\/webp/);
                assert.equal((await response.body()).subarray(0,4).toString(), 'RIFF');
            } finally { await phone.close(); }
            for (const target of hasTexture ? ['gradient', 'optical'] : ['gradient']) {
                await page.locator('#ag-backdrop').selectOption(target);
                await page.waitForFunction(choice => apioaiAppearance.get().sharedChoice === choice, target);
                await page.reload();
                assert.equal(await page.locator('#ag-backdrop').inputValue(), target);
            }
        }
        await transparency.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); }, initialTransparency);
        const guest = await browser.newPage({ viewport: page.viewportSize(), colorScheme: 'light' });
        try {
            await guest.goto(overview);
            await guest.locator('.ag-login > small').filter({ hasText: name }).waitFor();
            assert.ok(await guest.locator('.ag-mark').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
            if (shots) await guest.screenshot({ path: path.join(shots, id + '-login.png') });
        } finally {
            await guest.close();
        }
        await page.goto(overview);
        const dashboard = page.locator('#ag-dashboard');
        assert.equal(await page.locator('.ag-heading p').count(), 0);
        await verifyInterfaceColumns(dashboard, true);
        await page.locator('.ag-nav-group a').first().waitFor();
        await dashboard.locator('[data-module="10_system"] .table').waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await verifyPanelHeader(page);
        const desktopHeaderHeight = (await page.locator('.ag-heading').boundingBox()).height;
        const sidebar = page.locator('.ag-sidebar');
        if (id === 'apioai-liquid-glass')
            await page.waitForFunction(() => getComputedStyle(document.querySelector('.ag-sidebar'), '::before').backdropFilter.includes('url('));
        if (id === 'apioai-glassmorphism')
            assert.match(await sidebar.evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
        if (id === 'apioai-neumorphism')
            assert.equal(await sidebar.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        if (hasTexture) {
            await page.evaluate(async () => {
                const css = document.querySelector('link[rel=stylesheet][href*="/styles/"]').href;
                const expected = new URL('optical-glass.webp', css).href;
                const actual = getComputedStyle(document.body, '::before').backgroundImage.match(/url\("(.*?)"\)/)?.[1];
                if (actual !== expected) throw new Error('Background texture resolves outside the installed pack: ' + actual);
                const img = new Image();
                img.src = expected;
                await img.decode();
            });
            if (shots) {
                await page.evaluate(() => { const p = apioaiAppearance.get(); apioaiAppearance.set(p.mode, false, p.color, 'gradient'); });
                await page.screenshot({ path: path.join(shots, id + '-gradient.png') });
                await page.evaluate(() => { const p = apioaiAppearance.get(); apioaiAppearance.set(p.mode, false, p.color, 'optical'); });
            }
        }
        if (shots) await page.screenshot({ path: path.join(shots, id + '-desktop.png') });
        for (const width of [390, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await verifyInterfaceColumns(dashboard, true, true);
            await verifyPanelHeader(page);
            assert.ok(await page.locator('#ag-page-content').evaluate(el => el.scrollWidth <= el.clientWidth + 2));
            if (shots && width === 390) await page.screenshot({ path: path.join(shots, id + '-phone.png') });
        }
        await page.setViewportSize({ width: 1320, height: 820 });
        if (id === 'apioai-liquid-glass') {
            await verifyPeriodDrag(page);
            await verifyReadingContrast(page);
            await verifyLiquidGlass(page);
        }
        console.log('Verified LuCI theme selection, login, wallpaper, transparency and overview for', name,
            'desktop header', desktopHeaderHeight, 'px');
    }
    await page.goto(settings);
    for (const [id] of designs.slice(0, 3)) {
        const key = id === 'apioai-wrt-ui' ? 'dream' : id.slice(7);
        const tile = page.locator('.ag-style-item[data-style="' + key + '"]');
        await tile.getByRole('button', { name: '卸载', exact: true }).click();
        await tile.getByRole('button', { name: '下载', exact: true }).waitFor();
    }
    assert.equal(await page.locator('.ag-style-item[aria-current=true] h3').textContent(), 'Neumorphism');
    await page.goto(overview);

}

async function verifyLeaseActions(page, table) {
    await table.waitFor();
    const content = page.locator('#ag-page-content');
    const previousTop = await content.evaluate(el => el.scrollTop);
    const row = table.locator('tr').filter({ has: page.getByText(process.env.OEC_TEST_LEASE, { exact: true }) });
    const reserve = row.getByRole('button', { name: '设为静态' });
    await reserve.waitFor();
    assert.ok(await reserve.isEnabled());
    await row.getByRole('button', { name: '释放租约' }).click();
    const dialog = page.locator('#modal_overlay .modal');
    await dialog.getByText('释放 DHCP 租约', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: /取消|Cancel/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    await content.evaluate((el, top) => el.scrollTo({ top, behavior: 'instant' }), previousTop);
}

async function verifyEventLabels(page) {
    await page.goto(base + 'admin/services/dockerman/events');
    const refresh = page.locator('#view').getByRole('button', { name: /^(立即刷新|刷新|Refresh)$/ });
    await refresh.waitFor();
    const detail = ' /bin/echo ' + 'x'.repeat(280);
    const actions = ['create', 'future_action', 'exec_start:' + detail];
    await page.evaluate(async actions => {
        const fs = await L.require('fs');
        const exec = fs.exec.bind(fs);
        const stdout = actions.map(Action => JSON.stringify({
            Type: 'container', Action, Actor: { ID: 'demo', Attributes: {} }, scope: 'local', time: 1
        })).join('\n');
        fs.exec = (command, ...args) => command === '/usr/libexec/oec-docker-events'
            ? Promise.resolve({ code: 0, stdout }) : exec(command, ...args);
    }, actions);
    await refresh.click();
    const tokens = page.locator('td[data-name=action] > span');
    await tokens.nth(2).waitFor();
    assert.deepEqual((await tokens.allTextContents()).slice(0, 2), ['创建', 'future_action']);
    assert.equal(await tokens.last().getAttribute('title'), 'exec_start');
    assert.ok((await tokens.last().locator('..').textContent()).endsWith(':' + detail));
    const originalSize = page.viewportSize();
    for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 840 });
        assert.ok(await tokens.evaluateAll(spans => spans.every(span => {
            const range = document.createRange();
            range.selectNodeContents(span);
            const rects = Array.from(range.getClientRects());
            return rects.length && rects.every(rect => Math.abs(rect.top - rects[0].top) < 1);
        })), 'Docker action names must fit on a single line');
        assert.ok(await page.locator('#ag-page-content').evaluate(el => el.scrollWidth <= el.clientWidth + 2));
    }
    await page.setViewportSize(originalSize);
    await page.locator('#event-type-filter').selectOption('container');
    await page.locator('#event-subtype-filter').selectOption('exec_start');
    assert.deepEqual(JSON.parse(await page.locator('#view textarea[readonly]').inputValue()).map(e => e.Action), [actions[2]]);
}

(async () => {
    const password = fs.readFileSync(0, 'utf8');
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const errors = [];
    const shots = process.env.OEC_UI_SHOTS;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    let page;
    try {
        page = await browser.newPage({ viewport: { width: 1320, height: 820 }, colorScheme: 'light' });
        page.setDefaultTimeout(35000);
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(base + 'admin/status/overview');
        assert.equal(await page.locator('body.ag-auth').count(), 1);
        assert.equal(await page.locator('link[rel=stylesheet][href*="/argon/"]').count(), 0);
        assert.equal(await page.locator('html').getAttribute('data-design'), 'apioai-neumorphism');
        assert.equal(await page.locator('.ag-login > small').innerText(), 'Neumorphism');
        assert.ok(await page.locator('.ag-login').evaluate(el => {
            const style = getComputedStyle(el);
            return style.backdropFilter === 'none' && style.boxShadow !== 'none' &&
                !getComputedStyle(document.body, '::before').backgroundImage.includes('url(') &&
                !document.querySelector('link[href*="/styles/"], script[src*="/styles/"]');
        }), 'Fresh firmware loads the Neumorphism login from the base package');
        assert.ok(await page.locator('.ag-login img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
        const loginPassword = page.locator('[name=luci_password]');
        await loginPassword.focus();
        assert.deepEqual(await loginPassword.evaluate(el => [
            getComputedStyle(el.closest('label')).outlineStyle, getComputedStyle(el).outlineStyle
        ]), ['none', 'solid']);
        if (shots && !process.argv[2]) await page.screenshot({ path: path.join(shots, 'login.png') });
        await page.locator('[name=luci_username]').fill('root');
        await page.locator('[name=luci_password]').fill(password);
        await page.locator('form button[type=submit]').click();
        const dashboard = page.locator('#ag-dashboard');
        if (process.argv[2]) {
            await verifyBypassOverview(dashboard, process.argv[2], process.argv[3], shots);
            assert.deepEqual(errors, []);
            return;
        }
        await dashboard.locator('.ag-hero-facts').getByText('192.168.1.1', { exact: true }).waitFor();
        assert.equal(await page.locator('.ag-heading h1').innerText(), '状态总览');
        const sidebar = page.locator('.ag-sidebar');
        await sidebar.locator('.ag-nav-group h2').first().waitFor();
        assert.deepEqual(await sidebar.evaluate(el => ['.ag-nav-group h2', '.ag-nav-group li > a'].map(selector =>
            getComputedStyle(el.querySelector(selector)).fontSize)), ['16px', '15px']);
        const edges = await sidebar.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return [rect.top, innerHeight - rect.bottom];
        });
        assert.ok(edges.every((gap) => gap >= 12 && gap <= 28), 'Desktop sidebar should fill the viewport');
        assert.equal(await sidebar.getByText('apioai-wrt-ui', { exact: true }).count(), 0);
        await verifyInterfaceColumns(dashboard, true);
        await dashboard.locator('.ag-hero .ag-resource-list meter').first().waitFor();
        const summary = dashboard.locator(':scope > .ag-hero');
        assert.equal(await sidebar.getByRole('link', { name: '主题设置', exact: true }).count(), 1);
        assert.equal(await sidebar.locator('a[href*="/amlogic"]').count(), 0);
        const wear = await page.evaluate(async () => {
            const health = await L.require('apioai.emmc');
            const panel = health.render([{ a: '0x03', b: '0x0b', pre_eol: '0x01' }, { measure: 'remaining', percent: 12 }]);
            return [...panel.querySelectorAll('.ag-wear')].map(row => [row.querySelector('strong').textContent,
                row.querySelector('.ag-wear-track').style.getPropertyValue('--wear-end')]);
        });
        assert.deepEqual(wear, [['20–30%', '30%'], ['超过额定寿命', '100%'], ['88%', '88%']]);
        await summary.locator(':scope > .ag-resources > .ag-accelerators').waitFor({ state: 'attached' });
        const summaryBorders = async el => {
            const resources = el.querySelector(':scope > .ag-resources');
            const existing = el.querySelector(':scope > .ag-emmc');
            // The CI guest usually has no eMMC. Exercise the same optional panel as the real board.
            const health = existing || (await L.require('apioai.emmc')).render([{ name: 'eMMC', a: '0x02' }]);
            if (!existing) resources.before(health);
            try {
                return [health, resources].map(node => {
                    const css = getComputedStyle(node);
                    return [css.borderInlineStartWidth, css.borderBlockStartWidth];
                });
            } finally {
                if (!existing) health.remove();
            }
        };
        assert.deepEqual(await summary.evaluate(summaryBorders), [['1px', '0px'], ['1px', '0px']]);
        await dashboard.locator('#status_leases').getByText(process.env.OEC_TEST_LEASE, { exact: true }).waitFor();
        await verifyLeaseActions(page, dashboard.locator('#status_leases'));
        await dashboard.locator('[data-module="10_system"] .table').waitFor();
        assert.ok(await dashboard.evaluate(el => {
            const heading = document.querySelector('.ag-heading');
            return el.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom + 8;
        }));
        assert.equal(await page.getByRole('link', { name: '系统详情', exact: true }).count(), 0);
        await dashboard.locator('[data-module="30_network"] .ag-status-strip').waitFor();
        await dashboard.locator('[data-module="80_upnp"] .ag-status-body').waitFor();
        const overview = await dashboard.evaluate(el => {
            const panel = id => el.querySelector('[data-module="' + id + '"]');
            const rect = node => node.getBoundingClientRect();
            const sameRow = (left, right) => {
                const a = rect(left), b = rect(right);
                return a.left < b.left && Math.abs(a.width - b.width) <= 1 &&
                    Math.abs(a.top - b.top) <= 1 && Math.abs(a.bottom - b.bottom) <= 1;
            };
            const net = panel('30_network'), upnp = panel('80_upnp'), lease = panel('40_dhcp');
            const first = el.querySelector('.ag-overview-grid > :first-child');
            const second = el.querySelector('.ag-overview-grid > :nth-child(2)');
            return sameRow(panel('10_system'), panel('25_storage')) && sameRow(net, upnp) &&
                Math.abs(rect(first).left - rect(net).left) <= 1 && Math.abs(rect(second).left - rect(upnp).left) <= 1 &&
                rect(lease).top > rect(upnp).bottom && Math.abs(rect(lease).width - rect(el).width) <= 1;
        });
        assert.ok(overview, 'Status cards share columns, row heights and a full-width lease list');
        await page.locator('#ag-nav a[href$="/admin/network/network"]').waitFor();
        await verifyTraffic(page);
        const shell = () => page.evaluate(() => ['.ag-sidebar', '.ag-heading', '#ag-page-content'].map(selector => {
            const rect = document.querySelector(selector).getBoundingClientRect();
            return [rect.left, rect.top, rect.width, rect.height];
        }));
        const original = await shell();
        await page.locator('#ag-page-content').evaluate(el => { el.scrollTop = 180; });
        assert.deepEqual(await shell(), original);
        assert.ok(await page.locator('#ag-page-content').evaluate(el => el.scrollTop > 0 && window.scrollY === 0));
        assert.equal(await page.locator('html').getAttribute('data-design'), 'apioai-neumorphism');
        await verifyPanelHeader(page);
        await page.evaluate(async () => (await L.require('ui')).changes.displayStatus('notice', E('p', 'Configuration changes applied.')));
        const notice = page.locator('#modal_overlay > .modal.alert-message');
        await notice.waitFor();
        assert.ok(await notice.evaluate(el => {
            const r = el.getBoundingClientRect();
            return Math.abs(r.left + r.width / 2 - innerWidth / 2) <= 1 && Math.abs(r.top + r.height / 2 - innerHeight / 2) <= 1;
        }));
        await page.evaluate(async () => (await L.require('ui')).changes.displayStatus());
        await dashboard.getByRole('button', { name: /USB WAN/ }).click();
        const details = page.locator('#modal_overlay .ag-port-dialog');
        await details.getByText('usb0', { exact: true }).waitFor();
        assert.deepEqual(await shell(), original);
        assert.ok(await details.locator('.ag-port-facts > div').first().evaluate(el =>
            getComputedStyle(el).display === 'grid' && getComputedStyle(el).gridTemplateColumns.split(' ').length === 2));
        if (shots) await page.screenshot({ path: path.join(shots, 'port-dialog.png') });
        await page.getByRole('button', { name: '关闭', exact: true }).click();
        assert.deepEqual(await shell(), original);
        const menu = page.locator('#ag-nav');
        const services = menu.locator('[aria-labelledby="ag-group-admin-services"]');
        assert.equal(await menu.locator('#ag-group-admin-vpn, #ag-group-admin-control, #ag-group-admin-nas').count(), 0);
        for (const path of ['vpn/easytier', 'vpn/cloudflared', 'nas/samba4', 'control/wolultra', 'system/ttyd'])
            assert.equal(await services.locator('a[href$="/admin/' + path + '"]').count(), 1);
        const dockerman = menu.locator('a[href$="/admin/services/dockerman"]');
        await dockerman.waitFor({ state: 'visible' });
        assert.equal(await menu.locator('a[href*="/dockerman/"], a[href*="/easytier/"]').count(), 0);
        const detailLink = menu.locator('a[href$="/admin/system/startup"]');
        await detailLink.hover();
        assert.deepEqual(await detailLink.evaluate(el => {
            const css = getComputedStyle(el);
            return [css.outlineStyle, css.textDecorationLine, css.boxShadow];
        }), ['none', 'none', 'none']);
        assert.equal(await menu.locator('details, dialog').count(), 0);
        assert.equal(await menu.locator('[aria-current=page]').count(), 1);
        assert.equal(await menu.locator('.ag-nav-index [aria-current=location]').getAttribute('href'), '#ag-group-admin-status');
        const gaps = await dashboard.evaluate(el => {
            const [hero, middle, details] = Array.from(el.children, e => e.getBoundingClientRect());
            return [middle.top - hero.bottom, details.top - middle.bottom];
        });
        assert.ok(gaps.every(px => px >= 12), 'Dashboard card rows must stay separated');
        if (shots) await page.screenshot({ path: path.join(shots, 'desktop.png') });
        await page.evaluate(() => apioaiAppearance.set('auto', false));
        await page.emulateMedia({ colorScheme: 'dark' });
        const glass = dashboard.locator('.ag-ports');
        await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
        assert.equal(await glass.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        if (shots) await page.screenshot({ path: path.join(shots, 'overview-dark.png'), animations: 'disabled' });
        await page.setViewportSize({ width: 390, height: 844 });
        await verifyInterfaceColumns(dashboard, true, true);
        if (shots) await glass.screenshot({ path: path.join(shots, 'carrier-mobile-dark.png'), animations: 'disabled' });
        await page.emulateMedia({ colorScheme: 'light' });
        assert.deepEqual(await summary.evaluate(summaryBorders), [['0px', '1px'], ['0px', '1px']]);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.ok(await sidebar.evaluate(el => el.offsetHeight < innerHeight / 2));
        assert.ok(await menu.locator('.ag-nav-scroll').evaluate(el => el.scrollHeight > el.clientHeight));
        await menu.locator('.ag-nav-index a[href$="-services"]').click();
        assert.equal(await menu.locator('.ag-nav-index [aria-current=location]').getAttribute('href'), '#ag-group-admin-services');
        assert.ok((await menu.locator('.ag-nav-scroll [aria-current=page]').getAttribute('href')).endsWith('/admin/status/overview'));
        await dockerman.click();
        await page.locator('#ag-tabs a[href$="/admin/services/dockerman/compose"]').click();
        await page.getByRole('textbox', { name: 'Compose YAML' }).waitFor();
        await menu.locator('a[href$="/admin/status/overview"]').click();
        await page.locator('#ag-dashboard').waitFor();
        if (shots) await page.screenshot({ path: path.join(shots, 'mobile.png') });
        await page.locator('#ag-nav a[href$="/admin/system/apioai"]').click();
        await page.locator('#ag-look').selectOption('dark');
        await page.locator('#ag-reduce').check();
        await page.reload();
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
        assert.equal(await page.locator('html').getAttribute('data-solid'), 'true');
        await page.setViewportSize({ width: 1320, height: 820 });
        await menu.locator('a[href$="/admin/system/startup"]').click();
        const headerTabs = page.locator('.ag-heading #ag-tabs');
        await headerTabs.getByRole('button', { name: '启动脚本', exact: true }).waitFor();
        assert.equal(await page.getByRole('heading', { name: '启动项', exact: true }).count(), 1);
        await menu.locator('a[href$="/admin/status/routesj"]').click();
        await headerTabs.getByRole('button', { name: 'IPv6 路由', exact: true }).click();
        await page.locator('[data-tab=ipv6routing][data-tab-active=true]').waitFor();
        assert.equal(await headerTabs.locator('xpath=ancestor::header').locator('p').count(), 0);
        assert.ok(await headerTabs.evaluate(tabs => {
            const rail = tabs.getBoundingClientRect(), head = tabs.closest('header').getBoundingClientRect();
            const title = tabs.closest('header').querySelector('h1').getBoundingClientRect();
            return Math.abs(rail.height - title.height) <= 1 && Math.abs(rail.left + rail.width / 2 - head.left - head.width / 2) <= 1;
        }));
        await menu.locator('a[href$="/admin/system/system"]').click();
        const system = page.locator('#cbi-system-system');
        await headerTabs.getByRole('button', { name: '时间同步', exact: true }).click();
        await system.locator('[data-tab=timesync][data-tab-active=true]').waitFor();
        const originalTabs = system.locator(':scope > .cbi-tabmenu');
        assert.equal(await originalTabs.isVisible(), false);
        assert.deepEqual(await headerTabs.getByRole('button').allTextContents(), await originalTabs.locator('li[data-tab] > a').allTextContents());
        await headerTabs.getByRole('button', { name: '通用设置', exact: true }).click();
        await system.locator('#localtime').waitFor();
        for (const width of [1320, 390]) {
            await page.setViewportSize({ width, height: 820 });
            assert.ok(await system.locator('#localtime').evaluate(el => el.value.length > 0 && el.scrollWidth <= el.clientWidth + 1));
            assert.ok(await headerTabs.evaluate(el => {
                const rail = el.getBoundingClientRect(), head = el.closest('header').getBoundingClientRect();
                return Math.abs(rail.left + rail.width / 2 - head.left - head.width / 2) <= 1;
            }));
        }
        await menu.locator('a[href$="/admin/status/nftables"]').click();
        await page.locator('#view .cbi-section').first().waitFor();
        const previousSidebar = await sidebar.elementHandle();
        const opening = page.locator('#ag-page-content');
        const top = (await opening.boundingBox()).y;
        await menu.locator('a[href$="/admin/status/logs"]').click();
        await page.locator('#view #syslog').waitFor();
        assert.ok(Math.abs((await opening.boundingBox()).y - top) < 1, 'The content must stay in place when header tabs appear');
        await menu.locator('a[href$="/admin/status/realtime"]').click();
        const paneSelector = '.ag-document-slot[data-active] > iframe';
        const plugin = page.frameLocator(paneSelector);
        await plugin.locator('.ag-rt-plot:visible').first().waitFor();
        await page.goBack();
        await page.locator('#view #syslog').waitFor();
        assert.equal(await page.locator(paneSelector).count(), 0);
        assert.ok(await previousSidebar.evaluate(el => el === document.querySelector('.ag-sidebar')));
        await page.setViewportSize({ width: 1320, height: 820 });
        for (const [name, series] of [['load', 3], ['bandwidth', 2], ['connections', 3]]) {
            await page.goto(base + 'admin/status/realtime/' + name);
            const plot = plugin.locator('.ag-rt-plot:visible').first();
            await plot.waitFor();
            const chartFrame = await (await page.locator(paneSelector).elementHandle()).contentFrame();
            await chartFrame.waitForFunction(() => Array.from(document.querySelectorAll('.ag-rt-plot')).some(el =>
                el.offsetWidth > 0 && el.querySelector('.ag-rt-trace')?.points.numberOfItems > 2));
            assert.equal(await plot.locator('.ag-rt-trace').count(), series);
            assert.equal(await plot.locator('..').locator('.ag-rt-stats tr').count(), series);
        }
        await page.goto(base + 'admin/system/admin/sshkeys');
        const keyRow = plugin.locator('#view .cbi-dynlist > .add-item');
        await keyRow.waitFor();
        for (const width of [1320, 320]) {
            await page.setViewportSize({ width, height: 820 });
            assert.ok(await keyRow.evaluate(el => {
                const field = el.querySelector('input').getBoundingClientRect(), button = el.querySelector('button');
                const action = button.getBoundingClientRect();
                return Math.abs(field.top - action.top) <= 1 && field.right < action.left &&
                    action.right <= el.getBoundingClientRect().right + 1 && getComputedStyle(button).whiteSpace === 'nowrap';
            }));
        }
        await page.setViewportSize({ width: 1320, height: 820 });
        await menu.locator('a[href$="/admin/network/dhcp"]').click();
        await verifyLeaseActions(page, page.locator('#lease_status_table'));
        await page.locator('#cbi-dhcp-host .table').waitFor();
        assert.ok(await page.locator('#cbi-dhcp-host').evaluate(el =>
            Math.abs(el.offsetWidth - el.parentElement.clientWidth) <= 1));
        // The sidebar uses LuCI's firstchild alias, while the top tab uses the child URL.
        const checkTerminal = async () => {
            const frame = plugin.locator('#view > iframe');
            await frame.waitFor();
            assert.ok(await frame.evaluate(el => {
                const viewport = el.closest('.ag-content-scroll');
                const bottomGap = viewport.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
                return Math.abs(bottomGap - parseFloat(getComputedStyle(viewport).paddingBottom)) <= 2 && viewport.scrollHeight <= viewport.clientHeight + 1;
            }), 'Terminal should fill the remaining viewport');
        };
        await menu.locator('a[href$="/admin/system/ttyd"]').click();
        await checkTerminal();
        assert.equal(await menu.locator('.ag-nav-index [aria-current]').getAttribute('href'), '#ag-group-admin-services');
        await page.locator('.ag-heading').getByRole('link', { name: '配置', exact: true }).click();
        const command = page.locator('input[id$=".command"]').first();
        await command.waitFor();
        assert.equal(await command.inputValue(), '/bin/login -f root');
        await page.locator('.ag-heading').getByRole('link', { name: '终端', exact: true }).click();
        await checkTerminal();
        await menu.getByRole('link', { name: '软件包', exact: true }).click();
        await plugin.getByText('已安装', { exact: true }).first().waitFor();
        assert.equal(await page.locator('.ag-heading h1').innerText(), '软件包');
        await plugin.getByRole('button', { name: /上传软件包/ }).waitFor();
        await page.goto(base + 'admin/vpn/cloudflared/tunnels');
        await page.getByText(/cert\.pem/).waitFor();
        await page.goto(base + 'admin/vpn/cloudflared/log');
        await plugin.locator('#syslog[placeholder]').waitFor();
        assert.equal(await plugin.locator('#syslog').inputValue(), '');
        assert.deepEqual(await page.evaluate(() => ['Red', 'Green', 'Blue', 'Brightness'].map(k => _(k))),
            ['红色', '绿色', '蓝色', '亮度']);
        await verifyEventLabels(page);
        const previousSize = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(base + 'admin/status/processes');
        const processes = page.locator('#view table.table');
        await processes.locator('tr td:nth-child(3)').first().waitFor();
        assert.ok(await processes.evaluate(t => {
            const command = t.rows[0].cells[2], viewport = t.closest('.ag-content-scroll');
            t.scrollLeft = t.scrollWidth;
            return command.offsetWidth >= 200 && t.scrollLeft > 0 && viewport.scrollWidth <= viewport.clientWidth + 1;
        }), 'Process commands and the final action column should stay readable on mobile');
        await page.setViewportSize(previousSize);
        await menu.locator('a[href$="/admin/network/network"]').click();
        await headerTabs.getByRole('button', { name: '接口', exact: true }).click();
        const lan = page.locator('#cbi-network-lan');
        await lan.waitFor();
        assert.equal(await lan.evaluate(el => getComputedStyle(el).display), 'grid');
        assert.equal(await page.locator('link[rel=stylesheet][href*="/argon/"]').count(), 0);
        await lan.locator('.cbi-button-edit').click();
        await page.locator('#modal_overlay .modal .cbi-value:visible').first().waitFor();
        await page.locator('#modal_overlay').getByRole('button', { name: /取消|关闭|Dismiss|Cancel/ }).last().click();
        if (shots) await page.screenshot({ path: path.join(shots, 'interfaces.png') });
        await page.emulateMedia({ colorScheme: 'light' });
        await page.evaluate(() => apioaiAppearance.set('auto', false, apioaiAppearance.defaultColor));
        await verifyDesigns(page, browser, shots);
        await page.locator('#ag-nav a[href$="/admin/network/oecmode"]').click();
        assert.ok(await page.locator('form:has(#oec-mode-role)').evaluate(el => getComputedStyle(el).display === 'grid'));
        await page.locator('#oec-mode-routerIp').fill('192.168.22.1');
        await page.locator('#oec-mode-routerMask').fill('255.255.255.128');
        await page.locator('#oec-mode-start').fill('192.168.22.11');
        await page.locator('#oec-mode-end').fill('192.168.22.29');
        await page.getByRole('button', { name: '保存并应用' }).click();
        await page.getByText('已保存，8 秒后应用。', { exact: false }).waitFor();
        assert.deepEqual(errors, []);
        console.log(
            'Verified real LuCI login, dashboard telemetry and history, plugin navigation, mobile appearance and routing form'
        );
    } catch (error) {
        if (page) {
            console.error('LuCI page', new URL(page.url()).pathname, 'browser errors', errors);
            console.error((await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 1600));
            if (shots) await page.screenshot({ path: path.join(shots, 'failure.png'), timeout: 3000 }).catch(() => {});
        }
        throw error;
    } finally {
        await browser.close();
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
