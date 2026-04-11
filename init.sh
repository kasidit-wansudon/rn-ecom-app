#!/bin/bash
# init.sh — Scaffold React Native e-commerce app
set -e
echo "Scaffolding rn-ecom-app..."
mkdir -p src/screens/home
mkdir -p src/screens/product
mkdir -p src/screens/cart
mkdir -p src/screens/checkout
mkdir -p src/screens/orders
mkdir -p src/components
mkdir -p src/stores
mkdir -p src/services/api
mkdir -p src/navigation
mkdir -p src/utils
mkdir -p src/types
mkdir -p __tests__

cat > package.json << 'EOF'
{
  "name": "rn-ecom-app",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "android": "react-native run-android",
    "ios": "react-native run-ios",
    "start": "react-native start",
    "test": "jest"
  },
  "dependencies": {
    "react": "18.2.0",
    "react-native": "0.74.0",
    "zustand": "^4.5.0",
    "@react-navigation/native": "^6.1.0",
    "@react-navigation/stack": "^6.3.0",
    "@stripe/stripe-react-native": "^0.37.0",
    "nativewind": "^4.0.0",
    "axios": "^1.6.0"
  },
  "devDependencies": {
    "typescript": "^5.3.0",
    "@types/react": "^18.2.0",
    "@types/react-native": "^0.73.0"
  }
}
EOF

cat > .gitignore << 'EOF'
node_modules/
.env
android/app/build/
ios/build/
*.log
EOF

echo "✅ rn-ecom-app scaffold complete!"
echo "Next: npm install && npx react-native run-ios"
