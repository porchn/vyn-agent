import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { store } from "./store";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// เปิด store ให้เครื่องมือวินิจฉัย/ทดสอบ (CDP) อ่าน state ของแอปได้โดยตรง
// (แอปเป็น desktop ที่รันบนเครื่องผู้ใช้เอง — ไม่มีข้อมูลออกนอกเครื่อง)
(window as unknown as { __thaiStore?: typeof store }).__thaiStore = store;
