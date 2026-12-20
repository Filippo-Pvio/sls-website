import {defineConfig,devices} from '@playwright/test';
export default defineConfig({
 testDir:'.',
 testMatch:'sia-propstack-mobile.spec.js',
 reporter:'line',
 use:{serviceWorkers:'block'},
 projects:[
  {name:'desktop-chromium',use:{browserName:'chromium',viewport:{width:1440,height:900}}},
  {name:'iphone-webkit',use:{...devices['iPhone 13'],browserName:'webkit'}},
 ],
});
