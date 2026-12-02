'use strict';
'require fs';
'require poll';
'require view';

const logPath = '/var/log/cloudflared.log';
async function readLog() {
	try { return { text: await fs.read(logPath) || '' }; }
	catch (error) { return error.name === 'NotFoundError' ? { text: '' } : { error: error.message || String(error) }; }
}

function formatLine(line) {
	let data;
	try { data = JSON.parse(line); } catch (_) { return { text: line }; }
	if (!data || !data.time || !data.level || !data.message) return { text: line };
	const ms = Date.parse(data.time);
	const time = Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 19).replace('T', ' ') : data.time;
	const details = [['ip', 'IP'], ['tunnelID', 'ID'], ['error', 'Error'], ['config', 'Config'],
		['connection', 'Connection'], ['location', 'Location'], ['protocol', 'Protocol']];
	let text = '[' + time + '] [' + data.level + '] : ' + data.message;
	for (const [key, label] of details) {
		if (data[key] != null) text += ', ' + label + ': ' + (typeof data[key] === 'object' ? JSON.stringify(data[key]) : data[key]);
	}
	return { level: String(data.level).toLowerCase(), text };
}

return view.extend({
	load: readLog,
	render(initial) {
		const output = E('textarea', { id: 'syslog', class: 'cbi-input-textarea', readonly: true, wrap: 'off', rows: 20,
			'aria-label': _('Log'), placeholder: '暂无日志。' });
		const notice = E('p', { class: 'alert-message error', role: 'alert', hidden: true });
		const option = (value, label) => E('option', { value }, label);
		const level = E('select', { id: 'filter-level', change: show }, [
			option('all', _('All')), option('info', _('Info')), option('warn', _('Warn')), option('error', _('Error'))]);
		const direction = E('select', { id: 'log-direction', change: show }, [option('down', _('Down')), option('up', _('Up'))]);
		let rows = [], lastText;
		function show() {
			const selected = rows.filter(row => level.value === 'all' || row.level === level.value);
			if (direction.value === 'up') selected.reverse();
			const value = selected.map(row => row.text).join('\n');
			if (output.value !== value) output.value = value;
		}
		function update(result) {
			notice.hidden = !result.error;
			if (notice.textContent !== (result.error || '')) notice.textContent = result.error || '';
			if (result.error || result.text === lastText) return;
			lastText = result.text;
			rows = lastText.split(/\r?\n/).filter(Boolean).map(formatLine);
			show();
		}
		function download() {
			const url = URL.createObjectURL(new Blob([output.value], { type: 'text/plain;charset=utf-8' }));
			const link = E('a', { href: url, download: 'cloudflared.log' });
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		}
		update(initial);
		poll.add(() => readLog().then(update));
		return E('section', { class: 'cbi-section', id: 'logs' }, [
			E('div', { class: 'cbi-section-create' }, [
				E('label', { for: 'filter-level' }, _('Filter Level:')), level,
				E('label', { for: 'log-direction' }, _('Log Direction:')), direction,
				E('button', { class: 'cbi-button cbi-button-save', click: download }, _('Download Log'))
			]), notice, output]);
	},
	handleSaveApply: null, handleSave: null, handleReset: null
});
