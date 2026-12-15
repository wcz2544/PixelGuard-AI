import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.js';
import { MockApiClient } from './api/mock-client.js';
import { WorkspaceProvider } from './api/workspace.js';
import './styles/main.css';

const api = new MockApiClient(window.localStorage);

createRoot(document.getElementById('root')!).render(
  <BrowserRouter><WorkspaceProvider api={api}><App /></WorkspaceProvider></BrowserRouter>,
);
