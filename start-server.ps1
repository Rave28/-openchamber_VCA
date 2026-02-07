try {
    Write-Host "Starting OpenChamber Development Server..." -ForegroundColor Cyan
    Set-Location -Path $PSScriptRoot
    bun run dev
} catch {
    Write-Error "Failed to start server: $_"
    Read-Host "Press Enter to exit..."
}
