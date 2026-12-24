import { rename } from "node:fs/promises";

// Puts a finished temporary file in the place of another. Windows refuses while another program (an
// antivirus, a second editor window) has the old one open, usually for an instant: it is tried again.
export async function replaceFile(temporary: string, target: string) {
  for (let attempt = 0; ; attempt++) {
    try { return await rename(temporary, target); }
    catch (error: any) {
      if (attempt === 25 || !["EPERM", "EACCES", "EBUSY"].includes(error?.code)) throw error;
      await Bun.sleep(5 + attempt * 5);
    }
  }
}
