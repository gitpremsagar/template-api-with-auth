import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";

// Route Handlers
import authRoutes from "./module/auth/auth.routes";
import userRoutes from "./module/user/user.routes";

const app = express();
app.use(
  cors({
    origin: ["http://localhost:3000"],
    credentials: true,
    methods: ["GET", "POST", "PUT","PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 200,
  })
);

app.use(cookieParser());
app.use(express.json());
app.get("/", (req, res) => {
  res.send("Hello World! Test after reconnecting git!");
});

// endpoints
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);

const PORT = process.env.PORT || 3008;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
  console.log(`Cookie Domain: ${process.env.COOKIE_DOMAIN || "undefined (localhost)"}`);
  console.log(`Visit: http://localhost:${PORT}`);
});
