// Smokes that build a track without a game folder: the generator asks whether to choose the folder
// for the item boxes' files (itembox.brres). This answers it in the page, Cancel by default, which
// builds the track as it is, as before the question was asked.
export async function answerGeneratorFiles(page: any, answer = "Cancel") {
  await page.evaluate((label: string) => {
    const timer = setInterval(() => {
      const dialog = [...document.querySelectorAll('[role="alertdialog"]')].find((d) => d.textContent?.includes("The track needs files from the game"));
      const button = dialog && [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(label));
      if (button) { button.click(); clearInterval(timer); }
    }, 100);
    setTimeout(() => clearInterval(timer), 180000);
  }, answer);
}
