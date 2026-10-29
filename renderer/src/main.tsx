import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { RenderErrorBoundary } from './components/RenderErrorBoundary';
import './styles/base.css';
import './styles/workspace.css';
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><RenderErrorBoundary name="Workfolio" reloadOnRetry><App /></RenderErrorBoundary></React.StrictMode>);
