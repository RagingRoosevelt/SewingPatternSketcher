import { registerSW } from 'virtual:pwa-register';
import { startSketcher } from './app';

void startSketcher({ svgAction: 'save' });

// Precache the app for offline use; a new version waits until the user chooses to reload (PWA-4).
const updateSW = registerSW({
	onNeedRefresh() {
		const banner = document.createElement('div');
		banner.className = 'cad-toast update-prompt';
		banner.setAttribute('role', 'status');
		banner.textContent = 'A new version is available. ';
		const reload = document.createElement('button');
		reload.type = 'button';
		reload.className = 'btn-header primary';
		reload.textContent = 'Reload';
		reload.addEventListener('click', () => void updateSW(true));
		const later = document.createElement('button');
		later.type = 'button';
		later.className = 'btn-header';
		later.textContent = 'Later';
		later.addEventListener('click', () => banner.remove());
		banner.append(reload, later);
		document.body.append(banner);
	},
});
