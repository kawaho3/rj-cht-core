// Set the position in the browser so every new watchPosition() after a form load
// sees the same coordinates. CI denies permission prompts, so grant just this origin.
const setGeolocation = async ({ latitude, longitude, accuracy = 1 }) => {
  const { origin } = new URL(await browser.getUrl());
  await browser.sendCommandAndGetResult('Browser.setPermission', {
    permission: { name: 'geolocation' },
    setting: 'granted',
    origin,
  });
  await browser.sendCommandAndGetResult('Emulation.setGeolocationOverride', { latitude, longitude, accuracy });
};

module.exports = { setGeolocation };
