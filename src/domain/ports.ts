// ==========================================
// 🔌 層をまたぐ境界の型（ポート）
// ==========================================
// 📌 地図生成（render 層）と通知（discord 層）の境界で使う型を、
// どちらの層にも属さない domain に置く。
import type { NotifiableEvent } from "./types.js";

// 📡 送信する添付ファイル（地図画像）
export interface OutgoingAttachment {
  // 📌 添付ファイル名
  name: string;
  // 📦 添付ファイルのデータ（地図画像）
  data: Buffer;
}

// ⚠️ 地図画像の生成境界（render/maps/service.ts の実装を注入する。
// 生成失敗や対象外は null を返し、通知はテキストのみで送る）
export interface MapProvider {
  generate(event: NotifiableEvent): Promise<OutgoingAttachment | null>;
}
