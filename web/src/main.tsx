import { createRoot } from 'react-dom/client';
import { App, WorkspaceRouter } from './App.js';
import { createApiClient } from './api/client.js';
import { WorkspaceProvider } from './api/workspace.js';
import './styles/main.css';

const api = createApiClient();

createRoot(document.getElementById('root')!).render(
  <WorkspaceRouter><WorkspaceProvider api={api}><App /></WorkspaceProvider></WorkspaceRouter>,
);
