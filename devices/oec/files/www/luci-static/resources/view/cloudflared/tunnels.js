'use strict';
'require view';
'require fs';

function table(labels, rows, empty) {
	const cells = (tag, values) => values.map(value => E(tag, { class: tag === 'th' ? 'th' : 'td' },
		document.createTextNode(String(value ?? '—'))));
	const body = rows.length ? rows.map(row => E('tr', { class: 'tr' }, cells('td', row))) :
		[E('tr', { class: 'tr placeholder' }, E('td', { colspan: labels.length }, empty))];
	return E('table', { class: 'table cbi-section-table' }, [
		E('thead', {}, E('tr', { class: 'tr table-titles' }, cells('th', labels))), E('tbody', {}, body)
	]);
}

function date(value) {
	const time = Date.parse(value);
	return Number.isFinite(time) ? new Date(time).toLocaleString() : value;
}

return view.extend({
	async load() {
		try {
			const result = await fs.exec('/usr/bin/cloudflared', ['tunnel', 'list', '-o', 'json']);
			if (result.code !== 0) {
				const detail = [result.stderr, result.stdout].filter(Boolean).join('\n').trim();
				if (/cannot determine default origin certificate path|no file cert\.pem in/i.test(detail))
					return { certificateMissing: true };
				throw new Error(detail || _('Exit code') + ' ' + result.code);
			}
			const tunnels = JSON.parse(result.stdout);
			if (tunnels === null) return { tunnels: [] };
			if (!Array.isArray(tunnels)) throw new Error('cloudflared 返回的隧道列表格式异常。');
			return { tunnels };
		} catch (error) { return { error: error.message || String(error) }; }
	},
	render(result) {
		const heading = E('h3', {}, _('Tunnels Information'));
		if (result.certificateMissing)
			return E('section', { class: 'cbi-section' }, [heading, E('p', { class: 'cbi-section-descr' },
				'本机缺少列出账户隧道所需的 Cloudflare 源证书（cert.pem）。使用令牌运行的隧道可在 Cloudflare 控制台查看。')]);
		if (result.error) return E('section', { class: 'cbi-section' }, [heading,
			E('p', { class: 'alert-message error', role: 'alert' }, document.createTextNode(result.error))]);
		const detail = [], rows = [];
		for (const tunnel of result.tunnels) {
			const connections = Array.isArray(tunnel.connections) ? tunnel.connections : [];
			rows.push([tunnel.name, tunnel.id, date(tunnel.created_at), connections.length]);
			detail.push(E('section', { class: 'cbi-section' }, [
				E('h3', {}, document.createTextNode(_('Connections') + ' · ' + tunnel.name)),
				connections.length ? table([_('Connection ID'), _('Origin IP'), _('Opened At'), _('Data Center')],
					connections.map(c => [c.id, c.origin_ip, date(c.opened_at), c.colo_name])) : E('p', {}, _('No connections'))
			]));
		}
		return E([], [E('section', { class: 'cbi-section' }, [heading,
			table([_('Name'), _('ID'), _('Created At'), _('Connections')], rows, '当前账户没有隧道。')]), ...detail]);
	},
	handleSaveApply: null, handleSave: null, handleReset: null
});
