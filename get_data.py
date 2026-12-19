import yfinance as yf
import pandas as pd
import logging

# Set up basic logging for pipeline monitoring
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger("DataIngestion")

def get_clean_ohlcv(ticker_symbol: str, start_date: str, end_date: str) -> pd.DataFrame:
    """
    Downloads, cleans, and structures historical daily OHLCV data.
    
    Parameters:
    - ticker_symbol (str): The stock ticker (e.g., 'AAPL')
    - start_date (str): Start date in 'YYYY-MM-DD' format
    - end_date (str): End date in 'YYYY-MM-DD' format
    
    Returns:
    - pd.DataFrame: Cleaned OHLCV data with a DatetimeIndex.
    """
    logger.info(f"Initiating data fetch for {ticker_symbol} | {start_date} to {end_date}")
    
    try:
        # Download daily data
        # progress=False keeps the console clean during automated pipeline runs
        df = yf.download(
            tickers=ticker_symbol, 
            start=start_date, 
            end=end_date, 
            interval="1d", 
            progress=False
        )
        
        # Guard against empty DataFrames (e.g., delisted ticker or invalid dates)
        if df.empty:
            logger.warning(f"No data returned for {ticker_symbol}. Returning empty DataFrame.")
            return pd.DataFrame()

        # Newer versions of yfinance sometimes return a MultiIndex column structure.
        # We flatten this to a single level for easier feature engineering.
        if isinstance(df.columns, pd.MultiIndex):
            df.columns = df.columns.get_level_values(0)

        # Enforce exact column names and order
        required_cols = ['Open', 'High', 'Low', 'Close', 'Volume']
        if not all(col in df.columns for col in required_cols):
            logger.error("Missing expected OHLCV columns from yfinance payload.")
            return pd.DataFrame()
            
        df = df[required_cols]
        
        # Standardize column names to lowercase (standard Python convention)
        df.columns = [col.lower() for col in df.columns]

        # --- Handle Missing Values ---
        # 1. Forward-fill (ffill) missing data. In quant finance, this assumes 
        #    the price remains the same as the last known closing price, preventing 
        #    look-ahead bias that comes from interpolation.
        # 2. Drop any remaining NaNs (usually occurring at the very beginning of the series).
        missing_count = df.isna().sum().sum()
        if missing_count > 0:
            logger.info(f"Detected {missing_count} missing values. Applying ffill and dropna.")
            df = df.ffill().dropna()

        # Standardize the index
        df.index = pd.to_datetime(df.index)
        df.index.name = 'date'

        logger.info(f"Successfully processed {len(df)} rows of clean OHLCV data.")
        return df

    except Exception as e:
        logger.error(f"Pipeline failure for {ticker_symbol}: {str(e)}")
        return pd.DataFrame()

# ==========================================
# Example Usage
# ==========================================
if __name__ == "__main__":
    target_ticker = "SPY"
    start = "2020-01-01"
    end = "2023-12-31"
    
    historical_data = get_clean_ohlcv(target_ticker, start, end)
    
    if not historical_data.empty:
        print("\n--- Data Sample ---")
        print(historical_data.head())
        print("\n--- Data Information ---")
        historical_data.info()
