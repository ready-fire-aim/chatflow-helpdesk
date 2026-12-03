import dotenv from "dotenv";

// Load local overrides first, then default .env before any module reads process.env.
dotenv.config({ path: ".env.local" });
dotenv.config();
