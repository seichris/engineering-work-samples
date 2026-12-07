import './ui/styles.css';
import { mountDashboard } from './ui/dashboard';

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Missing #app element in index.html.');

mountDashboard(root);
