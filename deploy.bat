@echo off
REM ============================================
REM Hugging Face Space Deployment Script
REM Braains.io - Node.js / Phaser / Socket.io
REM ============================================

echo.
echo ============================================
echo Hugging Face Space Deployment
echo ============================================
echo.

REM Check if git is initialized
if not exist .git (
    echo Initializing Git repository...
    git init
) else (
    echo Git repository already initialized.
)

echo.
echo Adding Hugging Face remote repository...
git remote add hf https://huggingface.co/spaces/MyFelowBraains/BraainsIo 2>nul
if %errorlevel% neq 0 (
    echo Remote may already exist or URL is incorrect. Continuing...
)

echo.
echo Staging all files for commit...
git add .

echo.
echo Committing production build bundle...
git commit -m "Production: Hugging Face Single-Port Proxy Integration Deploy"

echo.
echo ============================================
echo READY TO PUSH
echo ============================================
echo Execute: git push -f hf master
echo.
echo When prompted for password, use your Hugging Face Access Token!
echo Get your token at: https://huggingface.co/settings/tokens
echo ============================================
echo.

REM Optional: Uncomment the line below to auto-push (requires token setup)
REM git push -f hf master

pause
