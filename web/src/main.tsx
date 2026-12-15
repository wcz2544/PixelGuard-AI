import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.js';
import { createApiClient } from './api/client.js';
import { WorkspaceProvider } from './api/workspace.js';
import './styles/main.css';

const api = createApiClient();

createRoot(document.getElementById('root')!).render(
  <BrowserRouter><WorkspaceProvider api={api}><App /></WorkspaceProvider></BrowserRouter>,
);
