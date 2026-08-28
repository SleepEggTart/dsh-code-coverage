# DSH Code Coverage 插件安装脚本（Windows）
# 通过 dsh 官方插件机制安装到 web profile
Write-Host "=== DSH Code Coverage Plugin Installation ===" -ForegroundColor Green

# Step 1: 检查前置条件
Write-Host "`nStep 1: Checking prerequisites..." -ForegroundColor Yellow
try {
    $nodeVersion = node --version
    Write-Host "✓ Node.js: $nodeVersion" -ForegroundColor Green
} catch {
    Write-Host "✗ Node.js not found. Please install Node.js >= 18" -ForegroundColor Red
    exit 1
}

try {
    dsh --version | Out-Null
    Write-Host "✓ DSH CLI found" -ForegroundColor Green
} catch {
    Write-Host "✗ DSH CLI not found. Please install DeepSeek Harness first" -ForegroundColor Red
    exit 1
}

# Step 2: 构建插件
Write-Host "`nStep 2: Building plugin..." -ForegroundColor Yellow
npm run build
if ($LASTEXITCODE -ne 0) {
    Write-Host "✗ Build failed" -ForegroundColor Red
    exit 1
}
Write-Host "✓ Plugin built successfully" -ForegroundColor Green

# Step 3: 打包 tgz
Write-Host "`nStep 3: Packing..." -ForegroundColor Yellow
npm pack
if ($LASTEXITCODE -ne 0) {
    Write-Host "✗ npm pack failed" -ForegroundColor Red
    exit 1
}
$tgz = Get-ChildItem -Filter "dsh-code-coverage-*.tgz" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host "✓ Package created: $($tgz.Name)" -ForegroundColor Green

# Step 4: 安装到 DSH web profile
Write-Host "`nStep 4: Installing to DSH web profile..." -ForegroundColor Yellow
dsh plugin --profile web add "./$($tgz.Name)"
if ($LASTEXITCODE -ne 0) {
    Write-Host "✗ Install failed" -ForegroundColor Red
    exit 1
}
Write-Host "✓ Plugin installed to DSH web profile" -ForegroundColor Green

# Step 5: 使用说明
Write-Host "`n=== Installation Complete ===" -ForegroundColor Green
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Cyan
Write-Host "1. Restart DSH:" -ForegroundColor White
Write-Host "   dsh web" -ForegroundColor White
Write-Host ""
Write-Host "2. Test the plugin in DSH:" -ForegroundColor White
Write-Host "   'Evaluate the AI code quality of this project'" -ForegroundColor White
Write-Host ""
Write-Host "3. Or use the CLI directly:" -ForegroundColor White
Write-Host "   node dist/cli.js --cwd . --json" -ForegroundColor White
Write-Host ""
Write-Host "Note: DSH loads plugins via 'dsh plugin add', not via ~/.dsh/config.yml" -ForegroundColor DarkGray
Write-Host ""
Write-Host "GitHub: https://github.com/SleepEggTart/dsh-code-coverage" -ForegroundColor Gray
