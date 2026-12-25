from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

from app.services.analysis import analyze_csv

router = APIRouter()

MAX_BYTES = 4_000_000  # Vercel refuses request bodies above 4.5 MB


@router.post("/analyze")
async def analyze_statement(file: UploadFile = File(...)):
    """
    Categorise a bank statement CSV and flag its unusual payments.

    Nothing is stored: the file is read in memory and the result goes straight
    back to the caller. No API key is needed.
    """
    if not (file.filename or "").lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted")

    content = await file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="That file is over 4 MB. Export a shorter date range.")

    try:
        return await run_in_threadpool(analyze_csv, content)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
