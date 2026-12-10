const express = require('express');
const app = express();
const PORT = process.env.PORT || 4001

app.use(express.json());

app.get('/health', (req,res) => {
    res.status(200).json({ status:'ok', service : 'mock-electroco'});
});
app.listen(PORT,
    () => console.log(`mock-electroco is listening on port ${PORT}`));