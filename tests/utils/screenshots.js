/**
 * This file uses the `sharp` library for image manipulation to overcome limitations
 * in WebdriverIO's native screenshot and window resizing capabilities.
 *
 * WebdriverIO's `setWindowSize` function has a minimum width of 500px,
 * which is insufficient for capturing mobile screenshots.
 * And the `takeScreenshot` captures the entire window size, not just the viewport.
 *
 * To address this, we capture the screenshot using WebdriverIO and then use
 * `sharp` to resize the image to match the desired viewport size. This ensures
 * that our screenshots accurately represent the mobile view of the application.
 */
/* global window */
const sharp = require('sharp');

const MOBILE_WINDOW_WIDTH = 768;
const MOBILE_VIEWPORT_WIDTH = 375;
const MOBILE_VIEWPORT_HEIGHT = 645;
const DESKTOP_WINDOW_WIDTH = 1440;
const DESKTOP_WINDOW_HEIGHT = 1024;
const HIGH_DENSITY_DISPLAY_2X = 2;

const isMobile = async () => {
  const width = await browser.execute(() => window.innerWidth);
  return width < MOBILE_WINDOW_WIDTH;
};

const resizeWindowForScreenshots = async (isMobileSuite = null) => {
  // Use explicit suite parameter if provided, otherwise fall back to window size detection
  const shouldUseMobile = isMobileSuite !== null ? isMobileSuite : await isMobile();
  
  await browser.setViewport({
    width: shouldUseMobile ? MOBILE_VIEWPORT_WIDTH : DESKTOP_WINDOW_WIDTH,
    height: shouldUseMobile ? MOBILE_VIEWPORT_HEIGHT : DESKTOP_WINDOW_HEIGHT,
    devicePixelRatio: shouldUseMobile ? HIGH_DENSITY_DISPLAY_2X : 1,
  });
};

const generateScreenshot = async (scenario, step) => {
  const device = await isMobile() ? 'mobile' : 'desktop';

  const filename = `./tests/e2e/visual/images/${scenario}-${step}-${device}.png`;

  const newScreenshot = await browser.takeScreenshot();
  let screenshotSharp = sharp(Buffer.from(newScreenshot, 'base64'));
  const metadata = await screenshotSharp.metadata();

  const isMobileDevice = await isMobile();
  const extractWidth = isMobileDevice ? Math.min(MOBILE_VIEWPORT_WIDTH*2, metadata.width) : metadata.width;
  const extractHeight = isMobileDevice ? Math.min(MOBILE_VIEWPORT_HEIGHT*2, metadata.height) : metadata.height;
  screenshotSharp = screenshotSharp.extract({
    width: extractWidth,
    height: extractHeight,
    left: 0,
    top: 0,
  });

  screenshotSharp = screenshotSharp.resize(
    extractWidth * HIGH_DENSITY_DISPLAY_2X,
    extractHeight * HIGH_DENSITY_DISPLAY_2X
  );

  await screenshotSharp.toFile(filename);
};

module.exports = {
  resizeWindowForScreenshots,
  generateScreenshot,
  isMobile,
};
