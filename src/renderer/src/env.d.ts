/// <reference types="vite/client" />
import type { antyApi } from '../../preload/index';

declare global {
  interface Window {
    antyApi: typeof antyApi;
  }
}

export {};
