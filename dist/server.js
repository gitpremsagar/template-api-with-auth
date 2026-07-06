"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_cron_1 = __importDefault(require("node-cron"));
const express_1 = __importDefault(require("express"));
const openingStock_controller_1 = require("./controller/openingStock.controller");
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const cors_1 = __importDefault(require("cors"));
// Route Handlers
const auth_routes_1 = __importDefault(require("./module/auth/auth.routes"));
const user_routes_1 = __importDefault(require("./module/user/user.routes"));
const app = (0, express_1.default)();
app.use((0, cors_1.default)({
    origin: ["http://localhost:3000"],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 200,
}));
app.use((0, cookie_parser_1.default)());
app.use(express_1.default.json());
app.get("/", (req, res) => {
    res.send("Hello World! Test after reconnecting git!");
});
// endpoints
app.use("/api/auth", auth_routes_1.default);
app.use("/api/users", user_routes_1.default);
const PORT = process.env.PORT || 3008;
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
    console.log(`Cookie Domain: ${process.env.COOKIE_DOMAIN || "undefined (localhost)"}`);
    console.log(`Visit: http://localhost:${PORT}`);
    // Daily opening stock snapshot at 2:00 AM (server local time)
    node_cron_1.default.schedule("0 2 * * *", async () => {
        try {
            const now = new Date();
            const snapshotDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
            const { productCount } = await (0, openingStock_controller_1.recordOpeningStockForDate)(snapshotDate);
            console.log(`[Cron] Opening stock recorded for ${snapshotDate.toISOString().slice(0, 10)} (${productCount} products)`);
        }
        catch (err) {
            console.error("[Cron] Opening stock recording failed:", err);
        }
    });
});
//# sourceMappingURL=server.js.map