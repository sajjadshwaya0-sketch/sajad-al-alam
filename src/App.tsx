import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { LockScreen } from './components/LockScreen';
import { Layout } from './components/Layout';
import { Dashboard } from './pages/Dashboard';
import { Employees } from './pages/Employees';
import { Structure } from './pages/Structure';
import { SalaryScales } from './pages/SalaryScales';
import { Allowances } from './pages/Allowances';
import { Promotions } from './pages/Promotions';
import { ServiceRecords } from './pages/ServiceRecords';
import { ExcelAuditor } from './pages/ExcelAuditor';
import { EmployeeImport } from './pages/EmployeeImport';
import { BatchTransactions } from './pages/BatchTransactions';
import { Reports } from './pages/Reports';
import { AdminOrders } from './pages/AdminOrders';
import { CalendarAlerts } from './pages/CalendarAlerts';
import { AuditLogPage } from './pages/AuditLogPage';
import { Settings } from './pages/Settings';

const AppRouter: React.FC = () => {
  const { ready, isLocked, page } = useApp();

  if (!ready) {
    return (
      <div className="lock-screen" style={{ color: '#fff', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>جارٍ تهيئة قاعدة البيانات المحلية...</div>
        <div style={{ fontSize: 13, opacity: 0.75 }}>علاوات وترفيعات قطاع الاعلام | sajad al-alam</div>
      </div>
    );
  }

  if (isLocked) {
    return <LockScreen />;
  }

  const renderPage = () => {
    switch (page) {
      case 'dashboard':
        return <Dashboard />;
      case 'employees':
        return <Employees />;
      case 'structure':
        return <Structure />;
      case 'salary-scales':
        return <SalaryScales />;
      case 'allowances':
        return <Allowances />;
      case 'promotions':
        return <Promotions />;
      case 'service-records':
        return <ServiceRecords />;
      case 'excel-auditor':
        return <ExcelAuditor />;
      case 'employee-import':
        return <EmployeeImport />;
      case 'batch-transactions':
        return <BatchTransactions />;
      case 'reports':
        return <Reports />;
      case 'admin-orders':
        return <AdminOrders />;
      case 'calendar':
        return <CalendarAlerts />;
      case 'audit-log':
        return <AuditLogPage />;
      case 'settings':
        return <Settings />;
      default:
        return <Dashboard />;
    }
  };

  return <Layout>{renderPage()}</Layout>;
};

export function App() {
  return (
    <AppProvider>
      <AppRouter />
    </AppProvider>
  );
}

export default App;
