// Commissions: agents' pending questions and approvals as cards. This first part is the engine
// (engine.js, from Agent Ask); the panel that draws the cards comes later, so the view draws
// nothing and starts no scan. The import keeps the engine loaded, so `herdr-app check` checks it.
import { View, div } from "gpui-kit";
import "./terminals.js";

export default class Commissions extends View {
  render() {
    return div().id("commissions").size_full();
  }
}
