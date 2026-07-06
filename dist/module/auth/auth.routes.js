"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const auth_controllers_1 = require("./auth.controllers");
const auth_middlewares_1 = require("./auth.middlewares");
const router = express_1.default.Router();
router.post("/sign-up", auth_middlewares_1.validateSignupForm, auth_controllers_1.signup);
router.post("/log-in", auth_middlewares_1.validateSigninForm, auth_controllers_1.signin);
router.post("/log-out", auth_controllers_1.signout);
router.post("/decode-access-token", auth_middlewares_1.validateAccessToken, auth_controllers_1.decodeAccessToken);
router.get("/profile", auth_middlewares_1.validateAccessToken, auth_controllers_1.getUserProfile);
router.patch("/profile", auth_middlewares_1.validateAccessToken, auth_middlewares_1.validateUpdateProfileForm, auth_controllers_1.updateProfile);
router.post("/refresh-access-token", auth_controllers_1.refreshAccessToken);
router.post("/change-password", auth_middlewares_1.validateAccessToken, auth_middlewares_1.validateChangePasswordForm, auth_controllers_1.changePassword);
exports.default = router;
//# sourceMappingURL=auth.routes.js.map