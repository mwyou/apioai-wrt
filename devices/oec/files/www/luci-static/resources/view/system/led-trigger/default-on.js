'use strict';
'require baseclass';
'require form';

const LEDSlider = form.Value.extend({
	formvalue(sectionId) {
		const percent = form.Value.prototype.formvalue.call(this, sectionId);
		return percent == null || percent === '' ? percent : String(Math.round(Number(percent) * 255 / 100));
	},

	renderWidget(sectionId, optionIndex, cfgvalue) {
		// One decimal place preserves every 8-bit level when the form is reopened and saved.
		const percent = Math.round(Number(cfgvalue ?? this.default) * 1000 / 255) / 10;
		const frame = form.Value.prototype.renderWidget.call(this, sectionId, optionIndex, String(percent));
		const slider = frame.querySelector('input');
		slider.min = 0;
		slider.max = 100;
		slider.step = '0.1';
		slider.type = 'range';
		slider.value = String(percent);
		slider.classList.remove('cbi-input-text');
		frame.classList.add('oec-led-control');
		const output = E('output', { for: slider.id });
		frame.append(' ', output);
		const update = () => {
			output.value = slider.value + '%';
			slider.setAttribute('aria-valuetext', output.value);
		};
		slider.addEventListener('input', update);
		slider.addEventListener('change', update);
		update();
		return frame;
	}
});

return baseclass.extend({
	trigger: _('Always on (kernel: default-on)'),
	description: _('The LED is always in default state on.'),
	kernel: true,

	addFormOptions: function(section) {
		const channels = [
			['color_red', _('Red'), '255'], ['color_green', _('Green'), '137'],
			['color_blue', _('Blue'), '143'], ['brightness', _('Brightness'), '255']
		];
		for (const [key, label, initial] of channels) {
			const option = section.option(LEDSlider, key, label);
			option.depends({ trigger: 'default-on', sysfs: 'oec:rgb:status' });
			option.default = initial;
			option.datatype = 'range(0,100)';
			option.retain = true;
			option.rmempty = false;
		}
	}
});
