const express = require('express');
const app = express();
app.use(express.json());
app.get('/health', (req,res) => {
    res.status(200).json({ service : 'mock-electroco'});
});
app.listen(process.env.PORT || 4001,
    () => console.log(`mock-electroco is listening on port ${process.env.PORT || 4001}`));