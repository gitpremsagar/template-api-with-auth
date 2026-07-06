"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.omitPassword = exports.toAuthUserPayload = void 0;
const toAuthUserPayload = (user) => ({
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    userType: user.userType,
});
exports.toAuthUserPayload = toAuthUserPayload;
const omitPassword = (user) => {
    const { password: _, ...rest } = user;
    return rest;
};
exports.omitPassword = omitPassword;
//# sourceMappingURL=user.js.map