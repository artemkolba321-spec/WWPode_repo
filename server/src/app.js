import express from "express";
import cors from "cors";

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "wwpode-registry"
  });
});

app.get("/api/packages", (req, res) => {
  res.json({
    packages: [],
    total: 0
  });
});

app.listen(PORT, () => {
  console.log(`WWPode Registry API listening on port ${PORT}`);
});
