import { makeSongExercise, parseMusicXml } from "./musicxml_loader.js";

const POLL_MS = 700;

/** Pop-up that reads a score, proposes its name and saves it to the library. */
export class SongImport {
  constructor({ api, player, onSaved }) {
    this.api = api;
    this.player = player;
    this.onSaved = onSaved;
    this.el = Object.fromEntries(["import-dialog", "import-close", "import-status", "import-progress", "import-form", "import-name", "import-info", "import-listen", "import-save", "import-error", "import-cancel"].map((id) => [id, document.getElementById(id)]));
    this.run = 0;
    const { el } = this;
    el["import-close"].addEventListener("click", () => el["import-dialog"].close());
    el["import-cancel"].addEventListener("click", () => el["import-dialog"].close());
    // The close event can arrive late, after the window was opened for another file.
    el["import-dialog"].addEventListener("close", () => { if (!el["import-dialog"].open) this.discard(); });
    el["import-form"].addEventListener("submit", (event) => { event.preventDefault(); this.save(); });
    el["import-name"].addEventListener("input", () => this.askReplace(false));
    el["import-listen"].addEventListener("click", () => this.toggleListen());
  }

  async open(files) {
    if (!files.length || this.el["import-dialog"].open) return;
    this.discard();
    const run = this.run += 1;
    const current = () => run === this.run;
    this.job = null;
    this.exercise = null;
    this.showReading([...files].length > 1 ? `Reading ${files.length} files…` : `Reading ${files[0].name}…`);
    this.el["import-dialog"].showModal();
    try {
      const body = new FormData();
      for (const file of files) body.append("files", file);
      let job = await this.api("/api/songs/import", { method: "POST", body, headers: {} });
      if (!current()) { this.drop(job.id); return; }
      this.job = job.id;
      while (job.status === "working") {
        this.el["import-status"].textContent = job.message;
        await new Promise((resolve) => { window.setTimeout(resolve, POLL_MS); });
        if (!current()) return;
        job = await this.api(`/api/songs/import/${job.id}`);
        if (!current()) return;
      }
      if (job.status === "failed") throw new Error(job.message);
      this.showNaming(job);
    } catch (error) {
      if (current()) this.showError(error.message);
    }
  }

  showReading(text) {
    this.el["import-status"].textContent = text;
    this.el["import-progress"].hidden = false;
    this.el["import-form"].hidden = true;
    this.el["import-error"].textContent = "";
  }

  showError(text) {
    this.el["import-progress"].hidden = true;
    this.el["import-status"].textContent = "This score could not be loaded.";
    this.el["import-error"].textContent = text;
  }

  showNaming(job) {
    const song = parseMusicXml(job.musicxml, job.proposed_name);
    this.exercise = makeSongExercise(song, "grand_stave", Math.round(song.tempo || 80));
    this.el["import-progress"].hidden = true;
    this.el["import-form"].hidden = false;
    this.el["import-status"].textContent = job.recognised ? "Recognition can make mistakes. Listen to check it before saving." : "Score loaded.";
    this.el["import-info"].textContent = `${song.measures.length} measures · ${this.exercise.notes.length} notes · ${song.key} · ${song.meter} · ${song.twoHands ? "both hands" : "one hand"}`;
    this.el["import-name"].value = job.proposed_name;
    this.askReplace(false);
    this.el["import-name"].focus();
    this.el["import-name"].select();
  }

  askReplace(needed, message = "") {
    this.replace = needed;
    this.el["import-save"].textContent = needed ? "Replace existing song" : "Save";
    this.el["import-error"].textContent = message;
  }

  async save() {
    const run = this.run;
    this.el["import-save"].disabled = true;
    try {
      const song = await this.api("/api/songs", { method: "POST", body: JSON.stringify({ import_id: this.job, name: this.el["import-name"].value, replace: this.replace }) });
      this.job = null;
      if (run === this.run) this.el["import-dialog"].close();
      this.onSaved(song);
    } catch (error) {
      if (run !== this.run) return;
      const exists = error.status === 409 && error.message.includes("already exists");
      this.askReplace(exists, exists ? `${error.message} Change the name, or replace it.` : error.message);
    } finally {
      this.el["import-save"].disabled = false;
    }
  }

  async toggleListen() {
    if (this.listening) { this.stopListening(); return; }
    await this.player.getContext().resume();
    if (!this.exercise) return;
    const began = performance.now() / 1000 + 0.15;
    this.player.start(this.exercise.notes, () => performance.now() / 1000 - began);
    this.listening = window.setTimeout(() => this.stopListening(), (this.exercise.endTime + 0.5) * 1000);
    this.el["import-listen"].textContent = "■ Stop";
  }

  stopListening() {
    if (this.listening) { window.clearTimeout(this.listening); this.player.stop(); }
    this.listening = null;
    this.el["import-listen"].textContent = "▶ Listen";
  }

  discard() {
    this.run += 1;
    this.stopListening();
    if (this.job) this.drop(this.job);
    this.job = null;
  }

  drop(id) { this.api(`/api/songs/import/${id}`, { method: "DELETE" }).catch(() => {}); }
}
